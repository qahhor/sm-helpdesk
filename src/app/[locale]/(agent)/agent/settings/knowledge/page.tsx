import { ArrowLeft, ArrowRight, ClipboardCheck, Eye, FileText, Plus, Search, Settings2 } from 'lucide-react';
import Form from 'next/form';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { isLocale, LOCALES } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { aiDailyLimitSetting } from '@/modules/hda/api/settings';
import { aiAuthoringSetting } from '@/modules/hdk/api/ai-authoring';
import { KB_LIST_QUERY_MAX, KB_LEVELS } from '@/modules/hdk/api/constants';
import { KB_LIST_STATES, listKbArticlesPage, visibleSections } from '@/modules/hdk/api/kb-list';
import { allowedDomainsSetting } from '@/modules/hdk/api/publish';
import { POPULAR_QUERIES_MAX, POPULAR_QUERY_MAX, popularQueriesSetting } from '@/modules/hdk/api/popular-queries';
import { currentProductVersionSetting } from '@/modules/hdk/api/screenshots';
import { hasPublishedRelease } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { STATE_TONE } from '../../kb/_flow/tones';
import { spaceName } from '../../kb/spaces/names';
import { settingsNav } from '../sections';
import { Preference } from './Preference';
import { directoryHref, directoryQuery, type Query, resultPage } from './view';

export const generateMetadata = localizedTitle('agent.settings.knowledge.title');
const path = '/agent/settings/knowledge';

export default async function KnowledgeSettingsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const [query, locale, t, dates, nav, spaces, domains, limit, version, enabled, phrases, released] = await Promise.all([
    searchParams, getLocale(), getTranslations('agent'), getDates(), settingsNav('knowledge'), visibleSections(staff),
    allowedDomainsSetting(staff), aiDailyLimitSetting(staff), currentProductVersionSetting(staff),
    aiAuthoringSetting(staff), popularQueriesSetting(staff), hasPublishedRelease(staff),
  ]);
  const place = isLocale(locale) ? locale : 'ru';
  const k = await getTranslations('agent.settings.knowledge');
  const s = await getTranslations('agent.solutions');
  const l = await getTranslations('agent.kb.list');
  const ui = await getTranslations('agent.settings.knowledge.desk');
  const filters = directoryQuery(query, KB_LIST_STATES, spaces.map(space => space.code));
  const { q, state, space, locale: language, verify, after } = filters;
  const active = Boolean(q || state || space || language || verify || after);
  const { rows: all, next } = await listKbArticlesPage(staff, filters.input);
  const { page, rows, more } = resultPage(all, filters.page);
  const states = {
    draft: s('statuses.draft'), in_review: t('kb.flow.states.in_review'), approved: ui('approved'),
    scheduled: ui('scheduled'), published: ui('published'), archived: s('statuses.archived'), changes: s('hasChanges'),
  };
  const max = { count: POPULAR_QUERIES_MAX, length: POPULAR_QUERY_MAX };
  const labels = {
    ...t.raw('settings.knowledge'),
    popularQueries: { ...k.raw('popularQueries'), intro: k('popularQueries.intro', max), invalid: k('popularQueries.invalid', max) },
  };
  const preferences = { max, labels, reauth: `/${locale}/staff/login?reauth=1&next=${encodeURIComponent('/' + locale + path)}` };
  return (
    <>
      <PageHeader title={k('title')} breadcrumbsLabel={t('breadcrumbs')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: k('title') }]}
        action={spaces.some(item => item.level >= KB_LEVELS.author) && (
          <Link href="/agent/kb/new?type=solution&from=knowledge" className={buttonVariants()}>
            <Plus className="size-4" aria-hidden />{s('new')}
          </Link>
        )}
      />
      <SettingsLayout {...nav}>
        <Card className="@container min-w-0 scroll-mt-header" id="directory">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3">
            <h2 className="me-auto flex items-center gap-2 text-base font-semibold">
              <FileText className="size-5 text-link" aria-hidden />{ui('directory')}
            </h2>
            <Link href="/agent/kb/tasks" className="inline-flex min-h-control items-center gap-2 rounded-control text-sm font-medium text-link hover:underline">
              <ClipboardCheck className="size-4" aria-hidden />{ui('tasks')}
            </Link>
            <a href="#preferences" className="inline-flex min-h-control items-center gap-2 rounded-control text-sm font-medium text-link hover:underline">
              <Settings2 className="size-4" aria-hidden />{ui('params')}
            </a>
          </div>
          <Form id="solution-filters" role="search" aria-label={s('filters.label')} action={`/${locale}${path}`} scroll={false}
            className="flex min-w-0 flex-col gap-2 p-4 pt-3" key={directoryHref(filters, 1, '')}>
            <div className="grid min-w-0 gap-2 @md:grid-cols-2 @4xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
              <div className="relative min-w-0 @md:col-span-2 @4xl:col-span-1">
                <Label htmlFor="solutions-q" className="sr-only">{ui('q')}</Label>
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground" aria-hidden />
                <Input id="solutions-q" type="search" name="q" autoComplete="off" data-live-search="" defaultValue={q}
                  maxLength={KB_LIST_QUERY_MAX} placeholder={ui('placeholder')} className="min-w-0 ps-9" />
              </div>
              <Select id="solutions-state" name="state" aria-label={s('filters.status')} defaultValue={state}>
                <option value="">{ui('any')}</option>
                {KB_LIST_STATES.map(key => <option key={key} value={key}>{states[key]}</option>)}
              </Select>
              <Select name="space" aria-label={l('filters.space')} defaultValue={space}>
                <option value="">{ui('spaces')}</option>
                {spaces.map(item => <option key={item.code} value={item.code}>{spaceName(item.names, place, item.code)}</option>)}
              </Select>
              <Select name="lang" aria-label={l('filters.locale')} defaultValue={language}>
                <option value="">{ui('langs')}</option>
                {LOCALES.map(lang => <option key={lang} value={lang}>{s(`locales.${lang}`)}</option>)}
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <label className="me-auto flex min-h-control items-center gap-2">
                <Checkbox name="verify" value="1" defaultChecked={verify} />{l('filters.needsVerification')}
              </label>
              {active && <Link href={path} scroll={false} className="inline-flex min-h-control items-center text-link hover:underline">{l('filters.reset')}</Link>}
              <SubmitButton variant="secondary" className="max-tablet:grow">{s('filters.apply')}</SubmitButton>
            </div>
          </Form>
          <div aria-live="polite" aria-atomic="true" className="sr-only">
            {rows.length ? ui('directory') + ' ' + rows.length : ui('empty')}
          </div>
          {!rows.length ? (
            <div className="flex flex-col items-center gap-2 border-t border-border p-6 text-center">
              <Search aria-hidden className="size-5 text-secondary-foreground" />
              <p className="font-semibold">{ui('empty')}</p>
              <p className="text-sm text-secondary-foreground">{active ? ui('try') : ui('start')}</p>
              {active && <Link href={path} className={buttonVariants({ variant: 'secondary' })}>{l('filters.reset')}</Link>}
            </div>
          ) : (
            <ul aria-label={ui('directory')} className="text-sm">
              {rows.map(row => {
                const href = '/agent/solutions/' + row.number;
                const archived = row.status === 'archived';
                const title = row.title || s('untitled');
                const home = spaceName(row.space.names, place, row.space.code);
                const location = [home, ...row.sections.map(section => spaceName(section, place, ''))].filter(Boolean).join(' / ');
                const status = archived ? 'archived' : row.flowState;
                return (
                  <li key={row.number} data-solution={row.number}
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t border-border px-4 py-3 hover:bg-card-soft @3xl:grid-cols-[minmax(0,1fr)_minmax(0,auto)_auto]">
                    <div className="col-span-2 flex min-w-0 flex-col gap-1 @3xl:col-span-1">
                      <Link href={href} prefetch={false} className="w-fit max-w-full rounded-control font-semibold wrap-anywhere text-link underline-offset-2 hover:underline">
                        {title}
                      </Link>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs wrap-anywhere text-secondary-foreground">
                        <span className="tabular-nums">#{row.number}</span>
                        <span>{location}</span>
                        <span>{s(`locales.${row.originalLocale}`)}</span>
                        <span>{ui('updated')} {dates.date(row.updatedOn)}</span>
                      </div>
                    </div>
                    <div className="flex min-w-0 flex-col items-start gap-1">
                      <StatusLabel className="max-w-full whitespace-normal" tone={status === 'archived' ? 'gray' : status === 'scheduled' ? 'purple' : STATE_TONE[status]}>
                        {states[status]}
                      </StatusLabel>
                      {status === 'published' && row.hasDraft && <span className="text-xs font-semibold text-label-blue-fg">{s('hasChanges')}</span>}
                      {!archived && row.verificationReason && <span className="text-xs font-semibold text-destructive-on-bg">{l('verification')}</span>}
                    </div>
                    <div className="flex items-center gap-1">
                      {!archived && <Link href={href + '/preview'} prefetch={false} title={s('preview.open')} aria-label={s('preview.open') + ' · ' + title}
                        className={buttonVariants({ variant: 'ghost', size: 'icon' })}>
                        <Eye className="size-4" aria-hidden />
                      </Link>}
                      <Link href={href} prefetch={false} aria-label={ui('open') + ' · ' + title}
                        className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                        {ui('open')}<ArrowRight className="size-4" aria-hidden />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {(page > 1 || after || more || next) && <nav className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-2" aria-label={ui('directory')}>
            {(page > 1 || after) && <Link href={directoryHref(filters, 1, '')} className="me-auto inline-flex min-h-control items-center text-sm text-link">{ui('first')}</Link>}
            {page > 1 && <Link href={directoryHref(filters, page - 1)} className={buttonVariants({ variant: 'secondary' })}><ArrowLeft className="size-4" aria-hidden />{ui('prev')}</Link>}
            {(more || next) && <Link href={more ? directoryHref(filters, page + 1) : directoryHref(filters, 1, next ?? '')} className={buttonVariants({ variant: 'secondary' })}>{ui('next')}<ArrowRight className="size-4" aria-hidden /></Link>}
          </nav>}
        </Card>

        <div id="preferences" className="@container flex min-w-0 scroll-mt-header flex-col gap-3">
          <h2 className="flex items-center gap-2 pt-2 text-base font-semibold"><Settings2 className="size-5 text-link" aria-hidden />{ui('params')}</h2>
          <div className="grid min-w-0 gap-4 @3xl:grid-cols-2">
            <Preference {...preferences} initial={{ kind: 'links', domains: domains.join('\n') }} />
            {/* После первого релиза текущую версию даёт он (миграция 0248), настройка ни на что не влияет (план HDK3, У13). */}
            {!released && <Preference {...preferences} initial={{ kind: 'version', version: version ?? '' }} />}
            <Preference {...preferences} initial={{ kind: 'authoring', enabled }} />
            <Preference {...preferences} initial={{ kind: 'limit', limit: String(limit) }} />
          </div>
          <Preference {...preferences} initial={{ kind: 'phrases', ru: phrases.ru.join('\n'), uz: phrases.uz.join('\n'), en: phrases.en.join('\n') }} />
        </div>
      </SettingsLayout>
    </>
  );
}
