import { BellRing, ChartColumn, ChevronDown, Clock3, PhoneCall, Plus, Search, Settings2, SlidersHorizontal, X } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { contactsEnabled } from '@/modules/hdt/api/contacts';
import { activityKinds, careBoard, CARE_MANUAL, CARE_STATUSES, CLIENT_FLAGS, isHdtError } from '@/modules/hdt/api/client-care';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { SectionTitle } from '@/ui/components/typography';
import { CareForm } from './CareForm';
import { OrgPicker, QuickFilters } from './CareControls';
import { CaseList } from './CaseList';
import { careDesk, ownerNames } from './desk';
import { careText, Choice, Fields, Note, root } from './view';

export const generateMetadata = localizedTitle('agent.clientCare.title');
const link = 'inline-flex min-h-control-small items-center gap-1.5 text-sm font-medium text-link hover:underline';
const summary = 'flex min-h-control-small cursor-pointer list-none items-center gap-2 rounded-control text-sm font-medium text-link focus-visible:ring-2 focus-visible:ring-ring';

export default async function CarePage({ searchParams }: PageProps<'/[locale]/agent/client-care'>) {
  const ctx = await requireStaffActor();
  const q = await searchParams;
  const { filters, fields, list, closed } = careDesk(q);
  const { t, agent, signal, errors } = await careText();
  const [month, common, contacts] = await Promise.all([
    getTranslations('agent.careReport'), getTranslations('common'), contactsEnabled(),
  ]);
  const board = await careBoard(ctx, filters).catch(error => {
    if (!isHdtError(error)) throw error;
    if (error.code === 'invalid_input') return null;
    notFound();
  });
  if (!board) return <Alert tone="danger">{t('invalid')} <TextLink href={root}>{t('reset')}</TextLink></Alert>;
  const { orgs, rows, total, next, staff, settings, counts } = board;
  const admin = ctx.actor.staffRole === 'admin';
  const names = ownerNames(staff);
  const owners = staff.filter(p => p.role === 'care').map(p => [p.userId, names.get(p.userId) ?? p.name] as const);
  const orgOptions = orgs.map(o => [o.orgId, o.name] as const);
  const extra = [
    orgOptions.find(([id]) => id === fields.orgId)?.[1],
    fields.category && t('category') + ' ' + fields.category,
    fields.signal && signal(fields.signal),
  ].filter(Boolean);
  const path = (changes: Record<string, string>) => {
    const state = new URLSearchParams(list);
    for (const [key, value] of Object.entries(changes)) {
      if (value) state.set(key, value);
      else state.delete(key);
    }
    return root + (state.size ? '?' + state : '');
  };
  const adding = settings.enabled && !!orgs.length && (q.open === '1' || (q.contact === '1' && !!fields.orgId));
  const arrow = <ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />;
  const navigation = (
    <div className="flex flex-wrap items-center gap-x-5">
      {contacts && <Link href="/agent/contacts" className={link}><PhoneCall aria-hidden className="size-4" />{agent('ccw.title')}</Link>}
      <Link href={root + '/prevention'} className={link}><BellRing aria-hidden className="size-4" />{t('prevention')}</Link>
      <Link href={root + '/report'} className={link}><ChartColumn aria-hidden className="size-4" />{month('report')}</Link>
      {admin && <Link href={root + '/preview'} className={link}>{t('trial')}</Link>}
    </div>
  );
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title={t('title')} breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[{ href: '/agent/metrics/clients', label: agent('metrics.nav.clients') }, { label: t('title') }]}
        action={settings.enabled && !!orgs.length && !adding && (
          <Link href={path({ open: '1' }) + '#new-case'} aria-label={t('open')} title={t('open')} className={buttonVariants({ variant: 'primary', className: 'max-tablet:px-3' })}>
            <Plus aria-hidden className="size-4" /><span className="max-tablet:sr-only">{t('open')}</span>
          </Link>
        )}
        meta={<>
          <div className="hidden tablet:block">{navigation}</div>
          <details className="group min-w-0 tablet:hidden">
            <summary className={summary}>{t('desk.links')}{arrow}</summary>
            {navigation}
          </details>
        </>}
      />
      {q.saved === '1' && <Alert tone="success">{t('saved')}</Alert>}
      {!settings.enabled && <Alert>{t('disabled')}</Alert>}
      {settings.enabled && !board.duty && admin && <Alert>{t('noDuty')}</Alert>}
      {!orgs.length && <Alert>{t('noOrgs')}</Alert>}
      {adding && (
        <Card id="new-case" className="grid min-w-0 scroll-mt-16 gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <SectionTitle>{t('open')}</SectionTitle>
            <Link href={path({})} className={buttonVariants({ variant: 'ghost', size: 'icon' })} aria-label={common('close')}>
              <X aria-hidden className="size-4" />
            </Link>
          </div>
          <p className="text-sm text-secondary-foreground">{t('desk.choose')}</p>
          <CareForm kind="open" list={list} errors={errors} label={t('open')} primary>
            <Fields />
            <OrgPicker choices={orgs.map(o => ({ id: o.orgId, name: o.name, company: o.externalCompanyId }))}
              initial={fields.orgId} labels={{ org: t('org'), search: t('desk.search'), choose: t('desk.select'), empty: t('desk.noname') }} />
            <Choice name="reason" value={q.contact === '1' ? 'other' : undefined} label={t('signalType')} choices={CARE_MANUAL.map(k => [k, t(k)])} />
            <Note label={t('note')} />
          </CareForm>
        </Card>
      )}
      {admin && (
        <Card className="min-w-0 px-4 py-1">
          <details open={!settings.enabled} className="group open:pb-3">
            <summary className={summary}><Settings2 aria-hidden className="size-4" />{t('settings')}{arrow}</summary>
            <CareForm kind="settings" errors={errors} label={t('save')}>
              <p className="mt-2 text-sm">{t('pilot')}</p>
              <p className="text-sm text-secondary-foreground">{t('automation')}</p>
              <Label><input className="size-4 accent-primary" type="checkbox" name="enabled" defaultChecked={settings.enabled} /> {t('enabled')}</Label>
              <Choice name="ownerId" label={t('duty')} choices={owners} empty={t('unassigned')} value={settings.ownerId ?? ''} />
            </CareForm>
          </details>
        </Card>
      )}
      <Card className="@container min-w-0">
        <form role="search" aria-label={t('desk.filters')} key={list} method="get" className="grid min-w-0 gap-3 p-3 tablet:p-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="relative min-w-0 grow basis-60 @max-lg:basis-full">
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" name="q" maxLength={100} defaultValue={fields.q} aria-label={t('desk.search')} placeholder={t('desk.search')} className="h-control ps-9" />
            </div>
            <Select aria-label={t('status')} className="h-control min-w-0 w-auto max-w-full @max-lg:flex-1" name="status" defaultValue={fields.status ?? ''}>
              <option value="">{t('active')}</option>
              {CARE_STATUSES.map(k => <option key={k} value={k}>{t(k)}</option>)}
            </Select>
            <SubmitButton>{t('apply')}</SubmitButton>
            {!!list && <Link className={link} href={root} aria-label={t('reset')} title={t('reset')}><X aria-hidden className="size-4 tablet:hidden" /><span className="max-tablet:sr-only">{t('reset')}</span></Link>}
          </div>
          <QuickFilters counts={counts} owners={[['free', t('unassigned')], ...owners]} ownerId={fields.ownerId}
            selected={{ mine: filters.mine, risk: filters.risk, overdue: filters.overdue }}
            labels={{ owner: t('owner'), any: t('desk.anyOwner'), quick: t('desk.quick'), scope: t('desk.scope'),
              mine: t('mine'), risk: t('risk'), overdue: t('overdue') }}>
            <details className="group min-w-0 max-w-full open:w-full">
              <summary className={summary}>
                <SlidersHorizontal aria-hidden className="size-4 shrink-0" />{t('filters')}{arrow}
                {!!extra.length && <span className="min-w-0 truncate text-xs text-secondary-foreground">{extra.join(' · ')}</span>}
              </summary>
              <div className="grid min-w-0 gap-3 pt-2 @2xl:grid-cols-3">
                <Choice name="orgId" label={t('org')} choices={orgOptions} empty={t('any')} value={fields.orgId} />
                <Choice name="category" label={t('category')} choices={['A', 'B', 'C', 'D'].map(k => [k, k])} empty={t('any')} value={fields.category} />
                <Choice name="signal" label={t('signalType')} choices={[...CLIENT_FLAGS, ...activityKinds, ...CARE_MANUAL].map(k => [k, signal(k)])} empty={t('any')} value={fields.signal} />
              </div>
            </details>
          </QuickFilters>
        </form>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
          <SectionTitle size="sub">{t('found', { count: total })}</SectionTitle>
          {!closed && <p className="hidden items-start gap-2 text-xs text-secondary-foreground @3xl:flex">
            <Clock3 aria-hidden className="size-4 shrink-0" />{t('intro')}
          </p>}
          {fields.before && <Link className={link} href={path({ before: '' })}>{t('desk.first')}</Link>}
        </div>
        {!rows.length
          ? <EmptyState text={t('empty')} kind="no-results" reset={list ? { href: root, label: t('reset') } : undefined} />
          : <CaseList rows={rows} staff={staff} list={list} closed={closed} />}
        {next && <div className="border-t border-border px-4 py-2"><Link className={link} href={path({ before: next })}>{t('more')}</Link></div>}
      </Card>
    </div>
  );
}
