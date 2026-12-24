import { ChevronDown, CloudUpload, KeyRound, Search, UsersRound } from 'lucide-react';
import Form from 'next/form';
import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { localizedHref } from '@/i18n/paths';
import { firstParam } from '@/lib/search-params';
import { listAudit } from '@/modules/hdc/api';
import { previewHrmKpi } from '@/modules/hdt/api';
import { hrmSettingsView, hrmWeek, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { FilterChips } from '@/ui/components/FilterChips';
import { Input } from '@/ui/components/input';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Tabs } from '@/ui/components/Tabs';
import { settingsNav } from '../sections';
import { setHrmKpiExportAction } from './actions';
import { ConnectionCheck } from './ConnectionCheck';
import { criteria, directory, fields, filters, HRM_PATH, hrmHref, tabs, weekOf } from './directory';
import { People } from './People';
import { KpiReview, Schedule } from './Review';

export const generateMetadata = localizedTitle('agent.settings.hrm.title');

const DONE = new Set(['linked', 'unlinked', 'exportOn', 'exportOff']);
const ERRORS = new Set(['stale_session', 'forbidden', 'not_found', 'invalid_input', 'hrm_taken']);

export default async function HrmSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/hrm'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.settings.hrm');
  const ui = await getTranslations('agent.settings.hrm.ui');
  const locale = (await getLocale()) as Locale;
  const query = await searchParams;
  const c = criteria(query);
  const now = new Date();
  const days = weekOf(now, c.week);
  const [data, workdays, audit, nav] = await Promise.all([
    c.tab === 'kpi' ? previewHrmKpi(staff, now) : hrmSettingsView(staff).then((view) => ({ view, batch: null })),
    c.tab === 'week' ? hrmWeek(staff, days[0]!.day) : [],
    c.tab === 'kpi' ? listAudit(staff, { action: 'hrm.kpi_exported', from: new Date(0), limit: 1 }) : null,
    settingsNav('hrm'),
  ]);
  const { view, batch } = data;
  const done = firstParam(query.done);
  const error = firstParam(query.error);
  const role = (key: string) => t(`settings.staff.roles.${key}`);
  const { visible, counts } = directory(view.staff, c, role);
  const linked = view.staff.filter((r) => r.employeeId !== null).length;
  const state = new URLSearchParams(fields(c)).toString();
  const reset = hrmHref({ ...c, find: '', filter: 'all' });
  const noLinks = !linked && c.tab !== 'people';

  return (
    <>
      <PageHeader
        title={s('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: s('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        {done && DONE.has(done) && <Alert tone="success">{s(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && <Alert tone="danger">{s(`errors.${error}`)}</Alert>}
        <div className="@container min-w-0 space-y-4">
          <div className="grid gap-3 @2xl:grid-cols-2">
            <Card className="flex min-w-0 flex-col gap-3 p-4 text-sm" data-testid="hrm-connection">
              <div className="flex flex-wrap items-center gap-2">
                <KeyRound aria-hidden className="size-5 text-label-blue-fg" />
                <h2 className="me-auto text-base font-semibold">{s('connection.title')}</h2>
                <StatusLabel tone={view.enabled ? 'blue' : 'orange'}>{view.enabled ? ui('keys') : s('connection.off')}</StatusLabel>
              </div>
              <p className="flex-1 text-secondary-foreground">{ui(view.enabled ? 'access' : 'noKeys')}</p>
              {view.enabled && <ConnectionCheck label={s('connection.check')} messages={{
                ok: s('check.ok'), not_connected: s('check.not_connected'), not_supported: s('check.not_supported'),
                refused: s('check.refused'), unavailable: s('check.unavailable'), bad_response: s('check.bad_response'),
              }} />}
              <details className="group">
                <summary className="flex min-h-control-small w-fit cursor-pointer list-none items-center gap-1 rounded-control font-semibold text-link focus-visible:ring-2 focus-visible:ring-ring">
                  {ui('setup')}<ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
                </summary>
                <div className="mt-2 space-y-2 rounded-control bg-card-soft p-3 wrap-anywhere">
                  <p>{ui('step1')}</p>
                  <code className="block text-caption" translate="no">VERIFIX_CLIENT_ID<br />VERIFIX_CLIENT_SECRET</code>
                  <p>{ui('step2')}</p>
                  <p className="text-label-orange-fg">{ui('limits')}</p>
                </div>
              </details>
            </Card>
            <Card className="flex min-w-0 flex-col gap-3 p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <CloudUpload aria-hidden className="size-5 text-label-teal-fg" />
                <h2 className="me-auto text-base font-semibold">{s('export.title')}</h2>
                <StatusLabel tone={view.kpiExportEnabled ? 'blue' : 'gray'}>{ui(view.kpiExportEnabled ? 'on' : 'off')}</StatusLabel>
              </div>
              <p className="flex-1 text-secondary-foreground">{ui('schedule')}</p>
              {view.kpiExportEnabled && <p className="text-label-orange-fg">{ui('pending')}</p>}
              <form action={setHrmKpiExportAction} className="flex flex-wrap items-center gap-3" data-testid="hrm-export">
                <input type="hidden" name="filters" value={state} />
                <input type="hidden" name="enabled" value={view.kpiExportEnabled ? 'false' : 'true'} />
                <SubmitButton variant="secondary" size="small">{s(view.kpiExportEnabled ? 'export.disable' : 'export.enable')}</SubmitButton>
                {c.tab !== 'kpi' && <Link prefetch={false} className="font-medium text-link hover:underline" href={hrmHref({ ...c, tab: 'kpi' })}>{ui('preview')}</Link>}
              </form>
            </Card>
          </div>
          <Card className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 pt-2">
              <Tabs label={s('title')} current={c.tab} items={tabs.map((tab) => ({ key: tab, label: ui(`tabs.${tab}`), href: hrmHref({ ...c, tab }) }))} />
              <div className="flex items-center gap-2 pb-2 text-sm font-medium text-secondary-foreground">
                <UsersRound aria-hidden className="size-4" />{ui('total', { count: linked, total: view.staff.length })}
              </div>
            </div>
            {!noLinks && <div className="flex flex-wrap items-center gap-3 border-b border-border p-3 @md:p-4">
              <Form action={localizedHref(locale, HRM_PATH)} role="search" prefetch={false} scroll={false} className="flex min-w-0 flex-1 basis-72 items-center gap-2">
                {Object.entries(fields({ ...c, find: '' })).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
                <Input id="list-q" name="find" key={c.find} placeholder={ui('placeholder')} aria-label={ui('search')} data-live-search=""
                  type="search" maxLength={100} autoComplete="off" defaultValue={c.find} className="min-w-0 flex-1" />
                <SubmitButton variant="primary" size="icon" aria-label={ui('find')}><Search aria-hidden className="size-4" /></SubmitButton>
              </Form>
              {c.tab === 'people' && <FilterChips label={ui('filter')} current={c.filter} items={filters.map((filter) => ({
                key: filter, href: hrmHref({ ...c, filter }), label: ui(`filters.${filter}`), count: counts[filter],
              }))} />}
              {(c.find || c.filter !== 'all') && <Link href={reset} className="text-sm text-link hover:underline">{ui('reset')}</Link>}
            </div>}
            {c.tab === 'people' && <People rows={visible} state={state} />}
            {c.tab === 'week' && <Schedule criteria={c} days={days} workdays={workdays} rows={visible} locale={locale} />}
            {batch && <KpiReview batch={batch} rows={visible} locale={locale} last={audit?.items[0]} />}
            {!visible.length && <div className="space-y-2 p-5 text-center text-sm">
              <p className="font-semibold">{ui(noLinks ? 'noLinks' : 'empty')}</p>
              {noLinks && <p className="text-secondary-foreground">{ui('noLinksHint')}</p>}
              {noLinks && <Button asChild variant="secondary"><Link href={HRM_PATH}>{ui('add')}</Link></Button>}
            </div>}
          </Card>
        </div>
      </SettingsLayout>
    </>
  );
}
