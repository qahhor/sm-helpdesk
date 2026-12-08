import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale, type Locale, LOCALES } from '@/i18n/locales';
import { ARTICLE_TYPES, type ArticleType, KB_LEVEL_MAX, KB_LEVELS, SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { type KbLanguageState, listKbArticles, visibleSections } from '@/modules/hdk/api/kb-list';
import { listTags } from '@/modules/hdk/api/tags';
import { listStaffDirectory, requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { Tabs } from '@/ui/components/Tabs';
import { BulkBar, BulkCheckbox } from './_flow/BulkBar';
import { bulkBarLabels } from './_flow/bulk-labels';
import { STATE_TONE } from './_flow/tones';
import { KbFilters } from './KbFilters';
import { kbTabs } from './tabs';
import { sectionPaths, spaceName } from './spaces/names';

export const generateMetadata = localizedTitle('agent.kb.list.title');

// Список статей базы знаний (веха K1, задача 9; ТЗ 18.9 "Список статей", строки 4518-4532; 18.11; решение 18 плана K1).
// Статьи всех видимых сотруднику пространств с хлебными крошками "База знаний > пространство > раздел", фильтры и
// поиск по заголовку. Видит любой сотрудник; что в списке, решает
// база по уровню в пространстве. "Новая статья" есть у того, кто автор хотя бы в одном пространстве.
// Веха K2, задача 8 (KB-55, строка 4531; решение 0215): панель массовых действий и флажки строк у того, кто автор хотя бы
// в одном пространстве; переносить можно в пространства, где он автор, права по каждой статье проверяет модуль hdk.
// Поток Д (строки 4521-4524; KB-20, KB-21): столбцы "Состояние" (версия языка оригинала, пометка "требует проверки") и
// "Проверена до" (просроченный срок назван словом), фильтр "Требуют проверки".

const BULK_FORM = 'kb-bulk';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANGUAGE_TONES: Record<KbLanguageState, StatusTone> = { none: 'gray', draft: 'blue', published: 'green', machine: 'purple', outdated: 'orange' };

type Query = { space?: string; section?: string; type?: string; lang?: string; owner?: string; q?: string; verify?: string };

export default async function KbListPage({ searchParams }: { searchParams: Promise<Query> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb');
  const l = await getTranslations('agent.kb.list');
  const linksNav = await getTranslations('agent.kb.links');
  const attentionNav = await getTranslations('agent.kb.attention');
  const imports = await getTranslations('agent.kb.imports');
  const media = await getTranslations('agent.kb.media');
  const translations = await getTranslations('agent.kb.translations');
  const s = await getTranslations('agent.solutions');
  const page = await getLocale();
  const place: Locale = isLocale(page) ? page : 'ru';
  const d = await getDates();
  const query = await searchParams;
  const spaces = await visibleSections(staff);
  const spaceCode = query.space && SPACE_CODE_PATTERN.test(query.space) && spaces.some((space) => space.code === query.space) ? query.space : undefined;
  const sectionId = query.section && UUID.test(query.section) ? query.section : undefined;
  const type = query.type && (ARTICLE_TYPES as readonly string[]).includes(query.type) ? (query.type as ArticleType) : undefined;
  const lang = query.lang && isLocale(query.lang) ? query.lang : undefined;
  const ownerId = query.owner && UUID.test(query.owner) ? query.owner : undefined;
  const q = query.q?.trim().slice(0, 200) || undefined;
  const verify = query.verify === '1';
  const [rows, directory] = await Promise.all([
    listKbArticles(staff, { ...(spaceCode ? { spaceCode } : {}), ...(sectionId ? { sectionId } : {}), ...(type ? { type } : {}), ...(lang ? { locale: lang } : {}), ...(ownerId ? { ownerId } : {}), ...(q ? { q } : {}), ...(verify ? { needsVerification: true } : {}) }),
    listStaffDirectory(staff),
  ]);
  const nameOf = new Map(directory.map((person) => [person.userId, person.name]));
  const canCreate = spaces.some((space) => space.level >= KB_LEVELS.author);
  const manager = spaces.some((space) => space.level >= KB_LEVEL_MAX);
  const filtered = Boolean(spaceCode || sectionId || type || lang || ownerId || q || verify);
  const f = await getTranslations('agent.kb.flow');
  const sectionName = (names: Partial<Record<Locale, string>>) => spaceName(names, place, s('space.noSection'));
  const b = await getTranslations('agent.kb.bulk');
  const bulk = canCreate
    ? {
        labels: await bulkBarLabels(),
        tags: (await listTags(staff)).map((tag) => ({ tagId: tag.tagId, name: spaceName(tag.name, place, '') })),
        spaces: spaces
          .filter((space) => space.level >= KB_LEVELS.author)
          .map((space) => {
            const names = new Map(space.sections.map((section) => [section.sectionId, sectionName(section.names)]));
            const paths = sectionPaths(space.sections, (id) => names.get(id) ?? '');
            return { code: space.code, name: spaceName(space.names, place, space.code), sections: space.sections.map((section) => ({ sectionId: section.sectionId, name: paths.get(section.sectionId) ?? '' })) };
          }),
      }
    : null;

  return (
    <>
      <PageHeader
        title={l('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: l('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          canCreate ? (
            <Link href="/agent/kb/new" className={buttonVariants({ variant: 'primary' })}>
              {l('create')}
            </Link>
          ) : undefined
        }
      />
      <Tabs label={l('tabs.label')} items={kbTabs(l)} current="articles" />
      <div className="flex flex-col gap-4">
        <nav aria-label={l('sectionsNav')} className="flex flex-wrap gap-3 text-sm">
          <Link href="/kb" className="text-link underline">{k('discovery.openHelp')}</Link>
          <Link href="/agent/kb/templates" className="text-link underline-offset-2 hover:underline">
            {l('links.templates')}
          </Link>
          <Link href="/agent/kb/blocks" className="text-link underline-offset-2 hover:underline">
            {l('links.blocks')}
          </Link>
          <Link href="/agent/kb/media" className="text-link underline-offset-2 hover:underline">
            {media('title')}
          </Link>
          <Link href="/agent/kb/translations" className="text-link underline-offset-2 hover:underline">
            {translations('title')}
          </Link>
          <Link href="/agent/kb/glossary" className="text-link underline-offset-2 hover:underline">
            {l('links.glossary')}
          </Link>
          {manager && (
            <>
              <Link href="/agent/kb/spaces" className="text-link underline-offset-2 hover:underline">
                {l('links.spaces')}
              </Link>
              <Link href="/agent/kb/imports" className="text-link underline-offset-2 hover:underline">
                {imports('title')}
              </Link>
            </>
          )}
          {canCreate && (
            <Link href="/agent/kb/gaps" className="text-link underline-offset-2 hover:underline">
              {l('links.gaps')}
            </Link>
          )}
          {/* Веха K5, задача 12: нерабочие ссылки опубликованных статей видимых пространств. */}
          <Link href="/agent/kb/links" className="text-link underline-offset-2 hover:underline">
            {linksNav('nav')}
          </Link>
          {/* Веха K8, KB-53: статьи с причинами проверить текст, пространства с уровнем 2. */}
          <Link href="/agent/kb/attention" className="text-link underline-offset-2 hover:underline">
            {attentionNav('nav')}
          </Link>
        </nav>
        <KbFilters
          values={{ spaceCode: spaceCode ?? '', sectionId: sectionId ?? '', type: type ?? '', locale: lang ?? '', ownerId: ownerId ?? '', q: q ?? '', verify }}
          spaces={spaces.map((space) => ({ value: space.code, label: spaceName(space.names, place, space.code) }))}
          sections={spaces
            .filter((space) => space.sections.length > 0 && (!spaceCode || space.code === spaceCode))
            .map((space) => {
              const names = new Map(space.sections.map((section) => [section.sectionId, sectionName(section.names)]));
              const paths = sectionPaths(space.sections, (id) => names.get(id) ?? '');
              return { label: spaceName(space.names, place, space.code), options: space.sections.map((section) => ({ value: section.sectionId, label: paths.get(section.sectionId) ?? '' })) };
            })}
          types={ARTICLE_TYPES.map((value) => ({ value, label: k(`types.${value}`) }))}
          locales={LOCALES.map((value) => ({ value, label: s(`locales.${value}`) }))}
          owners={[{ value: staff.actor.userId, label: l('filters.mine') }, ...directory.filter((person) => person.userId !== staff.actor.userId).map((person) => ({ value: person.userId, label: person.name }))]}
          labels={{
            label: l('filters.label'),
            q: l('filters.q'),
            space: l('filters.space'),
            section: l('filters.section'),
            type: l('filters.type'),
            locale: l('filters.locale'),
            owner: l('filters.owner'),
            verify: l('filters.needsVerification'),
            any: l('filters.any'),
            apply: l('filters.apply'),
            reset: l('filters.reset'),
          }}
        />
        {filtered && (
          <p className="text-sm">
            <Link href="/agent/kb" className="text-link underline-offset-2 hover:underline">
              {l('filters.reset')}
            </Link>
          </p>
        )}
        {bulk && rows.length > 0 && <BulkBar formId={BULK_FORM} labels={bulk.labels} spaces={bulk.spaces} staff={directory.map((person) => ({ userId: person.userId, name: person.name }))} tags={bulk.tags} />}
        {rows.length === 0 ? (
          <EmptyState title={filtered ? l('empty.filteredTitle') : l('empty.title')} text={filtered ? l('empty.filteredText') : l('empty.text')} />
        ) : (
          <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-label={l('listLabel')}>
            <table className="w-full text-sm" aria-label={l('listLabel')} data-testid="kb-list">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  {bulk && (
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      <span className="sr-only">{b('selectColumn')}</span>
                    </th>
                  )}
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {l('columns.article')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {l('columns.type')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {l('columns.state')}
                  </th>
                  {LOCALES.map((locale) => (
                    <th key={locale} scope="col" className="px-3 py-2 text-start font-medium">
                      <abbr title={s(`locales.${locale}`)} className="no-underline">
                        {locale.toUpperCase()}
                      </abbr>
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {l('columns.useful')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {l('columns.verifiedUntil')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {l('columns.updated')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const crumbs = [l('kb'), spaceName(row.space.names, place, row.space.code), ...row.sections.map(sectionName)];
                  return (
                    <tr key={row.articleId} data-article={row.number} className="border-b border-border align-top last:border-b-0">
                      {bulk && (
                        <td className="px-3 py-3">
                          <BulkCheckbox formId={BULK_FORM} number={row.number} label={b('select', { number: row.number })} />
                        </td>
                      )}
                      <th scope="row" className="px-3 py-3 text-start font-normal">
                        <span className="flex flex-col gap-1">
                          <span className="text-xs text-secondary-foreground" data-testid="kb-crumbs">
                            {crumbs.join(' > ')}
                          </span>
                          <Link href={`/agent/solutions/${row.number}`} className="break-words font-semibold text-link underline-offset-2 hover:underline" lang={row.originalLocale}>
                            {row.title || s('untitled')}
                          </Link>
                          <span className="flex flex-wrap gap-2 text-xs text-secondary-foreground">
                            <span>{s('numberLabel', { number: row.number })}</span>
                            {row.ownerId && <span>{l('owner', { name: nameOf.get(row.ownerId) ?? l('unknownOwner') })}</span>}
                            {row.status === 'archived' && <StatusLabel tone="orange">{s('statuses.archived')}</StatusLabel>}
                          </span>
                        </span>
                      </th>
                      <td className="px-3 py-3">{k(`types.${row.type}`)}</td>
                      <td className="px-3 py-3" data-column="state" data-state={row.flowState}>
                        <span className="flex flex-wrap gap-1">
                          <StatusLabel tone={STATE_TONE[row.flowState]}>{f(`states.${row.flowState}`)}</StatusLabel>
                          {row.flowState === 'published' && row.hasDraft && <StatusLabel tone="blue">{s('hasChanges')}</StatusLabel>}
                          {row.verificationReason && row.status === 'active' && <StatusLabel tone="danger">{l('verification')}</StatusLabel>}
                        </span>
                      </td>
                      {LOCALES.map((locale) => (
                        <td key={locale} className="px-3 py-3" data-locale={locale}>
                          <StatusLabel tone={LANGUAGE_TONES[row.languages[locale]]}>{l(`languages.${row.languages[locale]}`)}</StatusLabel>
                        </td>
                      ))}
                      <td className="px-3 py-3 tabular-nums">{row.helpedPercent === null ? l('noOutcomes') : l('helped', { percent: row.helpedPercent })}</td>
                      <td className="px-3 py-3 whitespace-nowrap" data-column="verified-until">
                        {row.verifiedUntil === null ? (
                          <span className="text-secondary-foreground">{l('noDate')}</span>
                        ) : row.verifiedExpired ? (
                          <span className="font-medium text-destructive-on-bg">{l('expired')}</span>
                        ) : (
                          d.date(`${row.verifiedUntil}T12:00:00Z`)
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">{d.dateTime(row.updatedOn)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </>
  );
}
