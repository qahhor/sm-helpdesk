import { ArrowRight, History, Search, X } from 'lucide-react';
import Form from 'next/form';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { localizedHref } from '@/i18n/paths';
import { firstParam } from '@/lib/search-params';
import { RECENT_CHANGES_GROUPS } from '@/modules/hdc/api';
import { listAuditNamed, requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionCard } from '@/ui/components/SectionCard';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { searchSettings } from '@/ui/shell/agent/settings-groups';
import { settingsNav } from './sections';
import { SettingsCatalog, SettingsMatches } from './SettingsCatalog';
import { SettingsGroupSelect } from './SettingsGroupSelect';

export const generateMetadata = localizedTitle('agent.settings.title');

const HOME = '/agent/settings';
const RECENT = 6;
const QUERY_MAX = 100;

export default async function SettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const th = await getTranslations('agent.settings.home');
  const ta = await getTranslations('agent.settings.audit');
  const locale = (await getLocale()) as Locale;
  const nav = await settingsNav(null);
  const params = await searchParams;
  const q = (firstParam(params.q) ?? '').trim().slice(0, QUERY_MAX);
  // Источник прав, названий и ссылок один и для меню, и для поиска.
  const sections = nav.groups.map(({ key, title, items }) => ({
    key, title,
    items: items.map((item) => {
      const summary = t(`settings.sections.${item.key}.summary`);
      const description = t(`settings.sections.${item.key}.text`);
      return { ...item, groupKey: key, groupTitle: title, summary, description, text: [summary, description, title].join(' ') };
    }),
  }));
  const group = sections.find((section) => section.key === firstParam(params.group));
  const filtering = !!(q || group);
  const matches = filtering ? searchSettings(sections.flatMap((section) => section.items), q) : [];
  const found = group ? matches.filter((item) => item.groupKey === group.key) : matches;
  const recent = filtering ? [] : (await listAuditNamed(staff, { groups: RECENT_CHANGES_GROUPS, limit: RECENT })).items;

  return (
    <>
      <PageHeader
        title={t('settings.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={filtering ? (
          <Link href="/agent/settings/audit" className={buttonVariants({ variant: 'secondary', size: 'small' })}>
            <History aria-hidden className="size-4" />
            <span className="hidden tablet:inline">{t('settings.sections.audit.title')}</span>
            <span className="tablet:hidden">{th('shortHistory')}</span>
          </Link>
        ) : (
          <a href="#settings-changes" className={buttonVariants({ variant: 'secondary', size: 'small' })}>
            <History aria-hidden className="size-4" />
            <span className="hidden tablet:inline">{th('recentTitle')}</span>
            <span className="tablet:hidden">{th('shortHistory')}</span>
          </a>
        )}
      />
      <SettingsLayout {...nav} menuLabel={nav.label}>
        <Card className="@container p-3">
          <Form
            role="search"
            action={localizedHref(locale, HOME)}
            scroll={false}
            prefetch={false}
            className="flex flex-wrap items-end gap-3"
            data-testid="settings-search"
          >
            <div className="flex min-w-0 basis-full flex-col gap-1 @xl:flex-1">
              <Label htmlFor="settings-q">{th('searchLabel')}</Label>
              <div className="relative">
                <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  key={q}
                  id="settings-q"
                  name="q"
                  type="search"
                  data-live-search=""
                  defaultValue={q}
                  placeholder={th('searchHint')}
                  maxLength={QUERY_MAX}
                  autoComplete="off"
                  className="ps-10"
                />
              </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1 @xl:flex-none">
              <Label htmlFor="settings-group">{th('group')}</Label>
              <SettingsGroupSelect key={group?.key ?? ''} current={group?.key ?? ''}>
                <option value="">{th('all')}</option>
                {sections.map((section) => <option key={section.key} value={section.key}>{section.title}</option>)}
              </SettingsGroupSelect>
            </div>
            <SubmitButton className="h-field">{th('search')}</SubmitButton>
          </Form>
        </Card>
        {filtering && found.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span role="status" className="font-medium">{th('found', { count: found.length })}</span>
            <TextLink href={HOME} variant="standalone" className="inline-flex min-h-control-small items-center gap-1">
              <X className="size-4" aria-hidden />{th('reset')}
            </TextLink>
          </div>
        )}
        {!filtering ? (
          <SettingsCatalog sections={sections} />
        ) : found.length ? (
          <SettingsMatches items={found} />
        ) : (
          <Card className="wrap-anywhere" role="status">
            <EmptyState
              kind="no-results"
              title={th('noResults')}
              text={th('noResultsText')}
              reset={{ href: HOME, label: th('reset') }}
              action={matches.length > 0 && (
                <TextLink href={`${HOME}?q=${encodeURIComponent(q)}`} variant="standalone">
                  {th('expand')} ({matches.length})
                </TextLink>
              )}
            />
          </Card>
        )}
        {!filtering && (
          <SectionCard
            id="settings-changes"
            className="scroll-mt-20"
            title={th('recentTitle')}
            description={th('recentText')}
            action={
              <TextLink href="/agent/settings/audit" variant="standalone" className="inline-flex min-h-control-small items-center gap-1 text-sm">
                {th('allAudit')} <ArrowRight className="size-4" aria-hidden />
              </TextLink>
            }
          >
            {recent.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{ta('empty')}</p>
            ) : (
              <ul className="divide-y divide-border text-sm" data-testid="settings-recent">
                {recent.map((row) => (
                  <li key={row.auditId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                    <span className="flex min-w-0 flex-col gap-1 wrap-anywhere">
                      <span className="font-medium">{ta(`actions.${row.action}`)}</span>
                      <span className="text-secondary-foreground">
                        {row.actorId ? (row.actorName ?? row.actorId) : ta(`actorTypes.${row.actorType === 'agent' ? 'agent' : 'system'}`)}
                      </span>
                    </span>
                    <span className="text-secondary-foreground tabular-nums">{formatDateTime(row.createdOn, locale)}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        )}
      </SettingsLayout>
    </>
  );
}
