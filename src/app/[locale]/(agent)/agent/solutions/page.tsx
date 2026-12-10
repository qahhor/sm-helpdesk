import { localizedTitle } from '@/i18n/page-metadata';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale, LOCALES, type Locale } from '@/i18n/locales';
import { assistantUseCounts } from '@/modules/hda/api/metrics';
import { articleMetrics, METRIC_PERIOD_DEFAULT, METRICS_ARTICLES_MAX, type MetricPeriod } from '@/modules/hdk/api/article-metrics';
import { canWriteSolutions, listSolutions, type SolutionListRow } from '@/modules/hdk/api/editor';
import { SOLUTION_LIST_STATUSES, SPACE_CODE_PATTERN, type SolutionListStatus } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { listTags } from '@/modules/hdk/api/tags';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../kb/section-nav';
import { Select } from '@/ui/components/select';
import { AgentMark } from '@/ui/components/AgentMark';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { Tabs } from '@/ui/components/Tabs';
import { STATE_TONE } from '../kb/_flow/tones';
import { kbTabs } from '../kb/tabs';
import { sectionPaths, spaceName } from '../kb/spaces/names';
import { SubmitButton } from '@/ui/components/SubmitButton';

export const generateMetadata = localizedTitle('agent.solutions.title');

// Решения (план M5, задача 3; UX-W-10): "Мои задачи" (мои черновики и мои решения на пересмотре) и список всех
// решений с фильтрами по статусу, модулю, языку и "На пересмотр" (FR-SOL-19, решение 18); у каждого решения показы и
// исходы (задача 11). Читают все сотрудники, новое решение создают роли черновиков. Веха K0, задача 5: фильтры
// "Пространство" и "Раздел" и столбец пространства с разделом; в выборе только пространства, видимые сотруднику.
// Веха K2, поток Д (ТЗ 18.9 строки 4521-4524; KB-20, KB-21): состояние согласования рядом со статусом, столбец
// "Проверена до" и фильтр "Требуют проверки" тем же правилом, что в /agent/kb (core/flow-list.ts).

const TONE: Record<SolutionListStatus, StatusTone> = {
  draft: 'gray',
  published: 'green',
  archived: 'orange',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SolutionsPage({ searchParams }: { searchParams: Promise<{ status?: string; module?: string; lang?: string; review?: string; space?: string; section?: string; tag?: string; verify?: string; period?: string }> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.solutions');
  const locale = await getLocale();
  const format = await getFormatter();
  const d = await getDates();
  const query = await searchParams;
  const status = (SOLUTION_LIST_STATUSES as readonly string[]).includes(query.status ?? '') ? (query.status as SolutionListStatus) : undefined;
  const moduleId = query.module && UUID.test(query.module) ? query.module : undefined;
  const lang: Locale | undefined = query.lang && isLocale(query.lang) ? query.lang : undefined;
  const review = query.review === '1';
  const verify = query.verify === '1';
  const f = await getTranslations('agent.kb.flow');
  const l = await getTranslations('agent.kb.list');
  const place: Locale = isLocale(locale) ? locale : 'ru';
  // Пространства с разделами одной транзакцией (веха K1, задача 9; долг 0193, пункт 12).
  const spaces = await visibleSections(staff);
  const details = spaces;
  const spaceCode = query.space && SPACE_CODE_PATTERN.test(query.space) && spaces.some((space) => space.code === query.space) ? query.space : undefined;
  // Раздел: идентификатор или none ("Без раздела"); раздел чужого пространства фильтр просто не найдёт.
  const sectionId = query.section === 'none' ? null : query.section && UUID.test(query.section) ? query.section : undefined;
  const tags = await listTags(staff);
  const tagId = query.tag && UUID.test(query.tag) ? query.tag : undefined;
  const tg = await getTranslations('agent.kb.tags');
  const tk = await getTranslations('agent.kb.tasks');
  const mt = await getTranslations('agent.kb.metrics');
  const spaceNameOf = new Map(spaces.map((space) => [space.spaceId, spaceName(space.names, place, space.code)]));
  const sectionNameOf = new Map(details.flatMap((detail) => detail.sections.map((section) => [section.sectionId, spaceName(section.names, place, s('space.noSection'))] as const)));
  const [mine, all, modules] = await Promise.all([
    listSolutions(staff, { mine: true }),
    listSolutions(staff, {
      ...(status ? { status } : {}),
      ...(moduleId ? { moduleId } : {}),
      ...(lang ? { locale: lang } : {}),
      ...(review ? { review: true } : {}),
      ...(spaceCode ? { spaceCode } : {}),
      ...(sectionId !== undefined ? { sectionId } : {}),
      ...(tagId ? { tagId } : {}),
      ...(verify ? { verification: true } : {}),
    }),
    listActiveModules(staff.actor, locale),
  ]);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  // Показатели за период (веха K8, KB-53; план K8-2, решение 7): по умолчанию 30 дней, "всё время" как раньше из счётчиков
  // статьи. Статьи без уровня 2 у сотрудника за период показывают одну ячейку "нет данных".
  const period: MetricPeriod = query.period === 'all' ? null : query.period === '7' ? 7 : query.period === '90' ? 90 : METRIC_PERIOD_DEFAULT;
  const listed = [...new Set([...mine, ...all].map((row) => row.articleId))].slice(0, METRICS_ARTICLES_MAX);
  // Сколько раз решением ответил AI-помощник (FR-SOL-19; план M5b, задача 10).
  // Ответы помощника за всё время нужны только статьям без показателей в режиме "всё время".
  const [byAssistant, metrics] = await Promise.all([period === null ? assistantUseCounts(staff, listed) : Promise.resolve(new Map<string, number>()), articleMetrics(staff, { articleIds: listed, periodDays: period })]);
  const noValue = <span className="text-secondary-foreground">{mt('notCounted')}</span>;
  const canWrite = await canWriteSolutions(staff);

  const table = (rows: SolutionListRow[], label: string, testId: string) => (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm" aria-label={label} data-testid={testId}>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            {(['number', 'title', 'module', 'space', 'language', 'status', 'views', 'shown', 'helped', 'notHelped', 'afterReading', 'assistant', 'staffUseful', 'verifiedUntil', 'updated'] as const).map((column) => (
              <th key={column} scope="col" className="px-3 py-2 text-start font-medium">
                {column === 'space' ? s('space.column') : s(`columns.${column}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.articleId} data-solution={row.number} className="border-b border-border align-top last:border-b-0">
              <td className="px-3 py-3 tabular-nums">{row.number}</td>
              <th scope="row" className="px-3 py-3 text-start font-normal">
                <Link href={`/agent/solutions/${row.number}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
                  {row.title || s('untitled')}
                </Link>
              </th>
              <td className="px-3 py-3">{row.moduleId ? (moduleName.get(row.moduleId) ?? s('moduleInactive')) : s('noModule')}</td>
              <td className="px-3 py-3" data-column="space">
                {row.sectionId
                  ? s('space.place', { space: spaceNameOf.get(row.spaceId) ?? '', section: sectionNameOf.get(row.sectionId) ?? s('space.noSection') })
                  : (spaceNameOf.get(row.spaceId) ?? '')}
              </td>
              <td className="px-3 py-3">{s(`locales.${row.originalLocale}`)}</td>
              <td className="px-3 py-3">
                <span className="flex flex-wrap gap-1">
                  <StatusLabel tone={TONE[row.status]}>{s(`statuses.${row.status}`)}</StatusLabel>
                  {row.status === 'published' && row.hasDraft && <StatusLabel tone="blue">{s('hasChanges')}</StatusLabel>}
                  {row.status !== 'archived' && row.flowState !== 'draft' && row.flowState !== 'published' && (
                    <StatusLabel tone={STATE_TONE[row.flowState]}>{f(`states.${row.flowState}`)}</StatusLabel>
                  )}
                  {row.status !== 'archived' && row.verificationReason && <StatusLabel tone="danger">{s('verification')}</StatusLabel>}
                  {row.audience === 'internal' && <StatusLabel tone="purple">{s('internalOnly')}</StatusLabel>}
                  {row.needsReview && <StatusLabel tone="danger">{s('needsReview')}</StatusLabel>}
                  {row.isAgentDraft && row.status !== 'published' && <AgentMark label={t('aiStaff.mark')} />}
                </span>
              </td>
              {(() => {
                const m = metrics.get(row.articleId);
                // Без показателей (нет уровня 2) за период: одна ячейка с пояснением вместо шести.
                if (!m && period !== null)
                  return (
                    <td colSpan={6} className="px-3 py-3 text-secondary-foreground" data-column="metrics">
                      {s('noMetrics')}
                    </td>
                  );
                // За всё время без показателей: прежние счётчики, у просмотров и обращений после чтения "нет данных".
                const value = (fromMetrics: number | undefined, allTime: number | null) => (fromMetrics !== undefined ? format.number(fromMetrics) : allTime !== null ? format.number(allTime) : noValue);
                return (
                  <>
                    <td className="px-3 py-3 tabular-nums" data-column="views">{value(m?.views, null)}</td>
                    <td className="px-3 py-3 tabular-nums" data-column="shown">{value(m?.shown, row.shownCount)}</td>
                    <td className="px-3 py-3 tabular-nums" data-column="helped">{value(m?.ratingsUp, row.helpedCount)}</td>
                    <td className="px-3 py-3 tabular-nums" data-column="not-helped">{value(m?.ratingsDown, row.notHelpedCount)}</td>
                    <td className="px-3 py-3 tabular-nums" data-column="after-reading">{value(m?.ticketsAfterReading, null)}</td>
                    <td className="px-3 py-3 tabular-nums" data-column="assistant">{value(m ? m.aiFirstLine + m.aiAnswers : undefined, byAssistant.get(row.articleId) ?? 0)}</td>
                  </>
                );
              })()}
              <td className="px-3 py-3 tabular-nums" data-column="staff-useful">{format.number(row.staffUsefulCount)}</td>
              <td className="px-3 py-3 whitespace-nowrap" data-column="verified-until">
                {row.verifiedUntil === null ? (
                  <span className="text-secondary-foreground">{l('noDate')}</span>
                ) : row.verifiedExpired ? (
                  <span className="font-medium text-destructive-on-bg">{s('expired')}</span>
                ) : (
                  d.date(`${row.verifiedUntil}T12:00:00Z`)
                )}
              </td>
              <td className="px-3 py-3 whitespace-nowrap">
                {d.dateTime(row.updatedOn)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );

  return (
    <>
      <PageHeader
        title={s('title')}
        breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: l('title'), href: '/agent/kb' }, { label: s('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          canWrite ? (
            <Link href="/agent/solutions/new" className={buttonVariants()}>
              {s('new')}
            </Link>
          ) : undefined
        }
      />
      <SectionNav {...await kbSectionNav(staff, 'articles', spaces)}>
        <Tabs label={l('tabs.label')} items={kbTabs(l)} current="solutions" />
        <div className="flex flex-col gap-6">
          <p className="text-sm text-secondary-foreground" data-testid="solutions-period">{s('periodNote', { period: mt(`periods.${period === null ? 'all' : String(period)}`) })}</p>
          <section aria-labelledby="solutions-mine" className="flex flex-col gap-3">
            <h2 id="solutions-mine" className="text-lg font-semibold">
              {s('mine.title')}
            </h2>
            <p className="text-sm text-secondary-foreground">{s('mine.intro')}</p>
            {/* Веха K2, задача 7: проверка, возвраты и публикация в "Моих задачах" базы знаний (решение 18 плана K2). */}
            <Link href="/agent/kb/tasks" className="self-start text-sm font-semibold text-link underline-offset-2 hover:underline">
              {tk('openAll')}
            </Link>
            {mine.length === 0 ? (
              <Card>
                <EmptyState title={s('mine.emptyTitle')} text={s('mine.emptyText')} />
              </Card>
            ) : (
              table(mine, s('mine.title'), 'solutions-mine')
            )}
          </section>

          <section aria-labelledby="solutions-all" className="flex flex-col gap-3">
            <h2 id="solutions-all" className="text-lg font-semibold">
              {s('all.title')}
            </h2>
            <form method="get" className="flex flex-wrap items-end gap-3" aria-label={s('filters.label')}>
              <div className="flex flex-col gap-1">
                <Label htmlFor="filter-period">{s('periodLabel')}</Label>
                <Select id="filter-period" name="period" defaultValue={period === null ? 'all' : String(period)}>
                  {(['7', '30', '90', 'all'] as const).map((value) => (
                    <option key={value} value={value}>
                      {mt(`periods.${value}`)}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="filter-status">{s('filters.status')}</Label>
                <Select id="filter-status" name="status" defaultValue={status ?? ''}>
                  <option value="">{s('filters.any')}</option>
                  {SOLUTION_LIST_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {s(`statuses.${value}`)}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="filter-module">{s('filters.module')}</Label>
                <Select id="filter-module" name="module" defaultValue={moduleId ?? ''}>
                  <option value="">{s('filters.any')}</option>
                  {modules.map((m) => (
                    <option key={m.moduleId} value={m.moduleId}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="filter-space">{s('space.space')}</Label>
                <Select id="filter-space" name="space" defaultValue={spaceCode ?? ''}>
                  <option value="">{s('filters.any')}</option>
                  {spaces.map((space) => (
                    <option key={space.code} value={space.code}>
                      {spaceName(space.names, place, space.code)}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="filter-section">{s('space.section')}</Label>
                <Select id="filter-section" name="section" defaultValue={sectionId === null ? 'none' : (sectionId ?? '')}>
                  <option value="">{s('filters.any')}</option>
                  <option value="none">{s('space.noSection')}</option>
                  {/* Выбрано пространство: только его разделы (проверка K0, F13). Вложенность путём "Родитель / раздел" (F12). */}
                  {details
                    .filter((detail) => !spaceCode || detail.code === spaceCode)
                    .map((detail) => {
                      if (detail.sections.length === 0) return null;
                      const paths = sectionPaths(detail.sections, (id) => sectionNameOf.get(id) ?? '');
                      return (
                        <optgroup key={detail.code} label={spaceName(detail.names, place, detail.code)}>
                          {detail.sections.map((section) => (
                            <option key={section.sectionId} value={section.sectionId}>
                              {paths.get(section.sectionId)}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="filter-tag">{tg('filter')}</Label>
                <Select id="filter-tag" name="tag" defaultValue={tagId ?? ''}>
                  <option value="">{tg('all')}</option>
                  {tags.map((tag) => (
                    <option key={tag.tagId} value={tag.tagId}>
                      {tag.name[place] ?? tag.name.ru}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="filter-lang">{s('filters.language')}</Label>
                <Select id="filter-lang" name="lang" defaultValue={lang ?? ''}>
                  <option value="">{s('filters.any')}</option>
                  {LOCALES.map((value) => (
                    <option key={value} value={value}>
                      {s(`locales.${value}`)}
                    </option>
                  ))}
                </Select>
              </div>
              <label className="flex items-center gap-2 self-center text-sm">
                <input type="checkbox" name="review" value="1" defaultChecked={review} className="size-4 accent-primary" />
                {s('filters.review')}
              </label>
              <label className="flex items-center gap-2 self-center text-sm">
                <input type="checkbox" name="verify" value="1" defaultChecked={verify} className="size-4 accent-primary" />
                {s('filters.verification')}
              </label>
              <SubmitButton variant="secondary">
                {s('filters.apply')}
              </SubmitButton>
            </form>
            <p className="text-sm text-secondary-foreground">{s('all.countsHint')}</p>
            {all.length === 0 ? (
              <Card>
                <EmptyState title={s('all.emptyTitle')} text={s('all.emptyText')} />
              </Card>
            ) : (
              table(all, s('all.title'), 'solutions-all')
            )}
          </section>
        </div>
      </SectionNav>
    </>
  );
}
