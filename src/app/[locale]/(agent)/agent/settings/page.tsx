import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { RECENT_CHANGES_GROUPS } from '@/modules/hdc/api';
import { listAuditNamed, requireStaffActor } from '@/modules/hdu/api';

import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionCard } from '@/ui/components/SectionCard';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { TextLink } from '@/ui/components/TextLink';
import { searchSettings } from '@/ui/shell/agent/settings-groups';
import { settingsNav } from './sections';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionLabel } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.settings.title');

// Главная "Настроек" (образец "Раздел с подразделами", раздел 8.11 ТЗ; план U1, решение 8; решение 0305): поиск по
// разделам (название и описание, обычная форма GET без скриптов), разделы карточками по группам с описанием (холст,
// метка Н1; план U2, шаг U2-10а: на 1024 меню свёрнуто до значков, и карточки - единственное оглавление с описаниями)
// и последние изменения конфигурации из журнала аудита (план HDC1, шаг 5: группы RECENT_CHANGES_GROUPS, только RECENT строк).

const RECENT = 6;
const QUERY_MAX = 100;

export default async function SettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const ta = await getTranslations('agent.settings.audit');
  const locale = (await getLocale()) as Locale;
  const nav = await settingsNav(null);
  const q = (firstParam((await searchParams).q) ?? '').trim().slice(0, QUERY_MAX);
  const sections = nav.groups.flatMap((group) => group.items.map((item) => ({ ...item, group: group.title ?? '', text: t(`settings.sections.${item.key}.text`) })));
  const found = q ? searchSettings(sections, q) : [];
  const recent = q ? [] : (await listAuditNamed(staff, { groups: RECENT_CHANGES_GROUPS, limit: RECENT })).items;
  return (
    <>
      <PageHeader title={t('settings.title')} breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SettingsLayout {...nav}>
        <p className="text-secondary-foreground">{t('settings.overviewIntro')}</p>
        <form method="get" role="search" className="flex flex-wrap items-end gap-2" data-testid="settings-search">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Label htmlFor="settings-q">{t('settings.home.searchLabel')}</Label>
            <Input id="settings-q" name="q" type="search" defaultValue={q} maxLength={QUERY_MAX} autoComplete="off" aria-describedby="settings-q-hint" />
          </div>
          <SubmitButton variant="secondary">
            {t('settings.home.search')}
          </SubmitButton>
          <p id="settings-q-hint" className="basis-full text-sm text-secondary-foreground">
            {t('settings.home.searchHint')}
          </p>
        </form>

        {q ? (
          found.length === 0 ? (
            <Card>
              <EmptyState kind="no-results" heading="h2" title={t('settings.home.noResults', { query: q })} text={t('settings.home.noResultsText')} reset={{ href: '/agent/settings', label: t('settings.home.reset') }} />
            </Card>
          ) : (
            <section aria-labelledby="settings-found" className="flex flex-col gap-2" data-testid="settings-found">
              <h2 id="settings-found" className="text-sm font-medium text-secondary-foreground">
                {t('settings.home.found', { count: found.length })}
              </h2>
              <ul className="flex flex-col gap-2">
                {found.map((section) => (
                  <li key={section.key}>
                    <Card>
                      <CardContent className="flex flex-col gap-1 pt-4">
                        <span className="text-caption text-secondary-foreground">{section.group}</span>
                        <TextLink href={section.href} variant="standalone" className="font-semibold">
                          {section.label}
                        </TextLink>
                        <p className="text-sm text-secondary-foreground">{section.text}</p>
                      </CardContent>
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          )
        ) : (
          <>
          {/* Разделы карточками по группам с описанием (холст, страница 9, метка Н1; план U2, шаг U2-10а). */}
          <div className="flex flex-col gap-6" data-testid="settings-overview">
            {nav.groups.map((group) => (
              <section key={group.key} aria-labelledby={`settings-group-${group.key}`} className="flex flex-col gap-3">
                <SectionLabel id={`settings-group-${group.key}`}>{group.title}</SectionLabel>
                <ul className="grid gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
                  {group.items.map((item) => (
                    <li key={item.key} className="flex">
                      <Link
                        href={item.href}
                        className="flex flex-1 flex-col gap-1 rounded-card border border-border bg-card px-4 py-3 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="font-semibold">{item.label}</span>
                        <span className="text-sm text-secondary-foreground">{t(`settings.sections.${item.key}.text`)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <SectionCard
            title={t('settings.home.recentTitle')}
            description={t('settings.home.recentText')}
            action={
              <TextLink href="/agent/settings/audit" variant="standalone" className="text-sm">
                {t('settings.home.allAudit')}
              </TextLink>
            }
          >
            {recent.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{ta('empty')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border text-sm" data-testid="settings-recent">
                {recent.map((row) => (
                  <li key={row.auditId} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
                    <span className="min-w-0 wrap-anywhere">
                      {ta(`actions.${row.action}`)}
                      <span className="text-secondary-foreground">
                        {' '}
                        · {row.actorId ? (row.actorName ?? row.actorId) : ta(`actorTypes.${row.actorType === 'agent' ? 'agent' : 'system'}`)}
                      </span>
                    </span>
                    <span className="whitespace-nowrap text-secondary-foreground">{formatDateTime(row.createdOn, locale)}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          </>
        )}
      </SettingsLayout>
    </>
  );
}
