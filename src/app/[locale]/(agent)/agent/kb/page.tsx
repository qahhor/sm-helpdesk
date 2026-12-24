import { ArrowUpRight, CircleCheck, CircleDashed, Plus, TriangleAlert, WandSparkles, PencilLine } from 'lucide-react';
import { cn } from '@/ui/cn';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale, type Locale, LOCALES } from '@/i18n/locales';
import { ARTICLE_TYPES, type ArticleType, KB_LEVELS, SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { KB_LIST_STATES, type KbLanguageState, listKbArticlesPage, visibleSections } from '@/modules/hdk/api/kb-list';
import { listTags } from '@/modules/hdk/api/tags';
import { listActiveModules } from '@/modules/hdr/api';
import { listStaffDirectory, requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { buttonVariants } from '@/ui/components/button';
import { listFooter, wholeListFooter } from '@/ui/components/list-footer';
import { Pagination } from '@/ui/components/Pagination';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { ListPage } from '@/ui/components/ListPage';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { BulkBar, BulkCheckbox } from './_flow/BulkBar';
import { bulkBarLabels } from './_flow/bulk-labels';
import { STATE_TONE } from './_flow/tones';
import { KbFilters } from './KbFilters';
import { kbSectionNav } from './section-nav';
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
// Шаблон списка ListPage и таблица DataTable (план U1; решение 0303). Подразделы базы знаний в левой колонке SectionNav
// вместо строки из 14 ссылок под заголовком (шаг U1-5, решение 0305); под заголовком только ссылка на публичную справку.

const BULK_FORM = 'kb-bulk';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const languageIcons = {
  published: [CircleCheck, 'text-label-green-fg'], draft: [PencilLine, 'text-label-blue-fg'],
  machine: [WandSparkles, 'text-label-purple-fg'], outdated: [TriangleAlert, 'text-label-orange-fg'],
  none: [CircleDashed, 'text-secondary-foreground'],
} as const satisfies Record<KbLanguageState, readonly [typeof CircleCheck, string]>;

type Query = Record<string, string | string[] | undefined>;
/** Курсор страницы списка и номер её первой строки для подвала. */
const CURSOR = /^\d{1,20}\.\d{1,12}$/;
const FROM = /^\d{1,7}$/;

export default async function KbListPage({ searchParams }: { searchParams: Promise<Query> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb');
  const l = await getTranslations('agent.kb.list');
  const s = await getTranslations('agent.solutions');
  const page = await getLocale();
  const place: Locale = isLocale(page) ? page : 'ru';
  const d = await getDates();
  const desk = await getTranslations('agent.kb.desk');
  const query = Object.fromEntries(Object.entries(await searchParams).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  const state = KB_LIST_STATES.find((key) => key === query.state);
  const spaces = await visibleSections(staff);
  const spaceCode = query.space && SPACE_CODE_PATTERN.test(query.space) && spaces.some((space) => space.code === query.space) ? query.space : undefined;
  const sectionSpace = query.section && UUID.test(query.section)
    ? spaces.find((space) => (!spaceCode || space.code === spaceCode) && space.sections.some((section) => section.sectionId === query.section))
    : undefined;
  const sectionId = sectionSpace ? query.section : undefined;
  const type = query.type && (ARTICLE_TYPES as readonly string[]).includes(query.type) ? (query.type as ArticleType) : undefined;
  const lang = query.lang && isLocale(query.lang) ? query.lang : undefined;
  const ownerId = query.owner && UUID.test(query.owner) ? query.owner : undefined;
  const q = query.q?.trim().slice(0, 200) || undefined;
  const verify = query.verify === '1';
  // Тег и модуль (план HDK3, часть А): прежде отбор по ним был только в списке решений.
  const [allTags, modules] = await Promise.all([listTags(staff), listActiveModules(staff.actor, place)]);
  const tagId = query.tag && allTags.some((tag) => tag.tagId === query.tag) ? query.tag : undefined;
  const moduleId = query.module && modules.some((item) => item.moduleId === query.module) ? query.module : undefined;
  const after = query.after && CURSOR.test(query.after) ? query.after : undefined;
  const from = after && query.from && FROM.test(query.from) ? Math.max(1, Number(query.from)) : 1;
  const [{ rows, next }, directory] = await Promise.all([
    listKbArticlesPage(staff, { state, ...(spaceCode ? { spaceCode } : {}), ...(sectionId ? { sectionId } : {}), ...(type ? { type } : {}), ...(lang ? { locale: lang } : {}), ...(ownerId ? { ownerId } : {}), ...(q ? { q } : {}), ...(verify ? { needsVerification: true } : {}), ...(tagId ? { tagId } : {}), ...(moduleId ? { moduleId } : {}), ...(after ? { after } : {}) }),
    listStaffDirectory(staff),
  ]);
  // Ссылки страниц с теми же фильтрами (план HDK2, У15).
  const filterParams = { ...(state ? { state } : {}), ...(spaceCode ? { space: spaceCode } : {}), ...(sectionId ? { section: sectionId } : {}), ...(type ? { type } : {}), ...(lang ? { lang } : {}), ...(ownerId ? { owner: ownerId } : {}), ...(q ? { q } : {}), ...(verify ? { verify: '1' } : {}), ...(tagId ? { tag: tagId } : {}), ...(moduleId ? { module: moduleId } : {}) };
  const listHref = (extra: Record<string, string> = {}) => {
    const params = new URLSearchParams({ ...filterParams, ...extra }).toString();
    return params ? `/agent/kb?${params}` : '/agent/kb';
  };
  const c = await getTranslations('common');
  const nameOf = new Map(directory.map((person) => [person.userId, person.name]));
  const canCreate = spaces.some((space) => space.level >= KB_LEVELS.author);
  const authorSpace = spaces.find((space) => space.level >= KB_LEVELS.author && space.code === (sectionSpace?.code ?? spaceCode));
  const defaults = new URLSearchParams({
    ...(authorSpace ? { space: authorSpace.code } : {}), ...(authorSpace && sectionId ? { section: sectionId } : {}),
    ...(type ? { type } : {}), ...(lang ? { lang } : {}),
  });
  const filtered = Boolean(state || spaceCode || sectionId || type || lang || ownerId || q || verify || tagId || moduleId);
  const f = await getTranslations('agent.kb.flow');
  const sectionName = (names: Partial<Record<Locale, string>>) => spaceName(names, place, s('space.noSection'));
  const b = await getTranslations('agent.kb.bulk');
  const bulk = canCreate
    ? {
        labels: await bulkBarLabels(),
        tags: allTags.map((tag) => ({ tagId: tag.tagId, name: spaceName(tag.name, place, '') })),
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
    <ListPage
      sectionNav={await kbSectionNav(staff, 'articles', spaces)}
      title={l('title')}
      breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: l('title') }]}
      breadcrumbsLabel={t('breadcrumbs')}
      action={
        canCreate ? (
          <Link href={defaults.size ? `/agent/kb/new?${defaults}` : '/agent/kb/new'} className={buttonVariants({ variant: 'primary' })}>
            <Plus className="size-4" aria-hidden />{l('create')}
          </Link>
        ) : undefined
      }
      tabs={
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <TextLink href="/kb" className="inline-flex min-h-control-small items-center gap-1 text-sm">
            {k('discovery.openHelp')}<ArrowUpRight className="size-4" aria-hidden />
          </TextLink>
        </div>
      }
      pagination={
        after || next ? (
          <Pagination
            label={c('pagination.label')}
            labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
            {...(after ? { firstHref: listHref() } : {})}
            {...(next ? { nextHref: listHref({ after: next, from: String(from + rows.length) }) } : {})}
          />
        ) : undefined
      }
      toolbar={
        <Card className="p-3">
          <KbFilters key={listHref()}
            filtered={filtered}
            states={KB_LIST_STATES.map((value) => ({
              value, label: value === 'changes' ? desk('added') : value === 'archived' ? s('statuses.archived') : f(`states.${value}`),
            }))}
            values={{ state: state ?? '', spaceCode: spaceCode ?? '', sectionId: sectionId ?? '', type: type ?? '', locale: lang ?? '', ownerId: ownerId ?? '', q: q ?? '', verify, tagId: tagId ?? '', moduleId: moduleId ?? '' }}
            tags={allTags.map((tag) => ({ value: tag.tagId, label: spaceName(tag.name, place, '') }))}
            modules={modules.map((item) => ({ value: item.moduleId, label: item.name }))}
            spaces={spaces.map((space) => ({ value: space.code, label: spaceName(space.names, place, space.code) }))}
            sections={spaces
              .filter((space) => space.sections.length > 0)
              .map((space) => {
                const names = new Map(space.sections.map((section) => [section.sectionId, sectionName(section.names)]));
                const paths = sectionPaths(space.sections, (id) => names.get(id) ?? '');
                return { code: space.code, label: spaceName(space.names, place, space.code), options: space.sections.map((section) => ({ value: section.sectionId, label: paths.get(section.sectionId) ?? '' })) };
              })}
            types={ARTICLE_TYPES.map((value) => ({ value, label: k(`types.${value}`) }))}
            locales={LOCALES.map((value) => ({ value, label: s(`locales.${value}`) }))}
            owners={[{ value: staff.actor.userId, label: l('filters.mine') }, ...directory.filter((person) => person.userId !== staff.actor.userId).map((person) => ({ value: person.userId, label: person.name }))]}
            labels={{
              label: l('filters.label'), state: desk('state'), placeholder: desk('search'),
              more: l('filters.more'),
              q: l('filters.q'),
              space: l('filters.space'),
              section: l('filters.section'),
              type: l('filters.type'),
              locale: l('filters.locale'),
              owner: l('filters.owner'),
              verify: l('filters.needsVerification'),
              tag: l('filters.tag'),
              module: l('filters.module'),
              any: l('filters.any'),
              apply: l('filters.apply'),
              reset: l('filters.reset'),
            }}
          />
        </Card>
      }
      empty={
        rows.length === 0 ? (
          <EmptyState
            kind={filtered ? 'no-results' : 'empty'}
            title={filtered ? l('empty.filteredTitle') : l('empty.title')}
            text={filtered ? l('empty.filteredText') : l('empty.text')}
            {...(filtered ? { reset: { href: '/agent/kb', label: l('filters.reset') } } : {})}
          />
        ) : undefined
      }
    >
      {bulk && rows.length > 0 && <BulkBar key={listHref({ from: String(from) })} formId={BULK_FORM} labels={bulk.labels} spaces={bulk.spaces} staff={directory.map((person) => ({ userId: person.userId, name: person.name }))} tags={bulk.tags} />}
      <TableFrame
        label={l('listLabel')}
        footer={after || next ? await listFooter({ from, to: from + rows.length - 1, select: Boolean(bulk) }) : await wholeListFooter(rows.length, { select: Boolean(bulk) })}
      >
        <Table aria-label={l('listLabel')} data-testid="kb-list" className="max-laptop:block">
          <THead className="max-laptop:sr-only">
            <tr>
              {bulk && <Th className="w-control pe-0"><span className="sr-only">{b('selectColumn')}</span></Th>}
              <Th className="w-2/5">{l('columns.article')}</Th>
              <Th>{l('columns.state')}</Th>
              <Th>{desk('languages')}</Th>
              <Th>{desk('quality')}</Th>
            </tr>
          </THead>
          <tbody className="max-laptop:block">
            {rows.map((row) => {
              const crumbs = [l('kb'), spaceName(row.space.names, place, row.space.code), ...row.sections.map(sectionName)];
              return (
                <Tr key={listHref() + row.articleId} data-article={row.number}
                  className="max-laptop:relative max-laptop:grid max-laptop:grid-cols-2 max-laptop:gap-3 max-laptop:p-3">
                  {bulk && (
                    <Td className="pe-0 max-laptop:absolute max-laptop:start-3 max-laptop:top-3 max-laptop:h-auto max-laptop:p-0">
                      <BulkCheckbox formId={BULK_FORM} number={row.number} label={b('select', { number: row.number })} />
                    </Td>
                  )}
                  <th scope="row" className={cn('px-3 py-3 text-start align-middle font-normal max-laptop:col-span-2 max-laptop:p-0', bulk && 'max-laptop:ps-8')}>
                    <span className="flex min-w-0 flex-col gap-1 wrap-anywhere">
                      <Link href={`/agent/solutions/${row.number}`} className="font-semibold text-link underline-offset-2 hover:underline" lang={row.originalLocale}>
                        {row.title || s('untitled')}
                      </Link>
                      <span className="text-xs text-secondary-foreground" data-testid="kb-crumbs">
                        <span className="sr-only">{crumbs[0]} &gt; </span>{crumbs.slice(1).join(' > ')}
                      </span>
                      <span className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-secondary-foreground">
                        <span className="font-semibold tabular-nums">#{row.number}</span>
                        <span>{k(`types.${row.type}`)}</span>
                        {row.ownerId && <span title={l('owner', { name: nameOf.get(row.ownerId) ?? l('unknownOwner') })}>{nameOf.get(row.ownerId) ?? l('unknownOwner')}</span>}
                      </span>
                    </span>
                  </th>
                  <Td data-column="state" data-state={row.flowState} className="max-laptop:col-span-2 max-laptop:h-auto max-laptop:p-0">
                    <div className="flex flex-col items-start gap-1.5 max-laptop:flex-row max-laptop:flex-wrap max-laptop:items-center">
                      {row.status === 'archived' ? <StatusLabel tone="gray">{s('statuses.archived')}</StatusLabel> : (
                        <StatusLabel tone={STATE_TONE[row.flowState]} className={cn('max-w-full gap-1.5 whitespace-normal border-0 py-1',
                          { draft: 'bg-label-gray-bg', in_review: 'bg-label-blue-bg', approved: 'bg-label-teal-bg', scheduled: 'bg-label-purple-bg text-label-purple-fg', published: 'bg-label-green-bg' }[row.flowState])}>
                          <span aria-hidden className="size-1.5 shrink-0 rounded-chip bg-current" />{f(`states.${row.flowState}`)}
                        </StatusLabel>
                      )}
                      {row.status === 'active' && row.flowState === 'published' && row.hasDraft && <span className="text-xs font-semibold text-label-blue-fg">{s('hasChanges')}</span>}
                      {row.verificationReason && row.status === 'active' && <span className="text-xs font-semibold text-destructive-on-bg">{l('verification')}</span>}
                      <time dateTime={row.updatedOn.toISOString()} className="text-xs text-secondary-foreground tabular-nums max-laptop:ms-auto">
                        <span className="sr-only">{l('columns.updated')} </span>{d.dateTime(row.updatedOn)}
                      </time>
                    </div>
                  </Td>
                  <Td className="max-laptop:h-auto max-laptop:p-0">
                    <div className="flex flex-col gap-1 text-xs">
                      {LOCALES.map((locale) => {
                        const value = row.languages[locale];
                        const [Icon, tone] = languageIcons[value];
                        return (
                          <span key={locale} className={cn('flex items-center gap-1.5', tone)}>
                            <abbr className="font-semibold no-underline" title={s(`locales.${locale}`)}>{locale.toUpperCase()}</abbr>
                            <Icon aria-hidden className="size-3.5 shrink-0" />
                            <span data-locale={locale} className="wrap-anywhere">{l(`languages.${value}`)}</span>
                          </span>
                        );
                      })}
                    </div>
                  </Td>
                  <Td className="max-laptop:h-auto max-laptop:p-0">
                    <div className="flex flex-col items-start gap-1 text-xs tabular-nums">
                      <span className="text-secondary-foreground">{l('columns.verifiedUntil')}</span>
                      <span data-column="verified-until" className={cn('font-medium', row.verifiedExpired && 'text-destructive-on-bg')}>
                        {row.verifiedUntil === null ? l('noDate') : row.verifiedExpired ? l('expired') : d.date(`${row.verifiedUntil}T12:00:00Z`)}
                      </span>
                      <span className="text-secondary-foreground">{row.helpedPercent === null ? l('noOutcomes') : l('helped', { percent: row.helpedPercent })}</span>
                    </div>
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </TableFrame>
    </ListPage>
  );
}
