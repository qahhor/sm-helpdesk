import 'server-only';
import { searchText } from '@/db/search';
import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { isLocale, type Locale } from '@/i18n/locales';
import { noSolutionHandoffs } from '@/modules/hda/api/gaps';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { ticketTopics, unsolvedTopics } from '@/modules/hdt/api/gaps';
import { createDraftTx } from '../core/articles';
import { requireLevelInDefault } from '../core/levels';
import { insertNoteTx } from '../core/staff-notes';
import { solutionDocSchema } from '../doc-schema';
import { HdkError, parseOrThrow } from '../error';
import { groupTopics, type TopicGroup, type TopicHit } from '../gap-topic';
import { GAP_SOURCES, GAP_STATUSES, type GapSource, type GapStatus, KB_LEVELS, TITLE_MAX } from '../pref';
import { kbArticles, kbArticleSources, kbGaps, kbSearchLog, kbSuggestMisses } from '../schema';
import { maskQuery } from './misses';

// Модуль hdk, слой api: пробелы в знаниях (веха K4, задача 5; ТЗ KB-26, SK4 шаг 5, 18.8 строка 4402, 18.5 строка
// 4250, экран 18.9; решение 9 плана K4; решение 0235). Ночная задача kb.gaps собирает темы из трёх источников:
// поиск без результата (журнал поиска и запросы подсказки), обращения, решённые без статьи, и передачи помощника
// первой линии "нет решения". Тема это текст после маски данных, ключ темы свёрнутый текст без стоп-слов
// (gap-topic.ts); модель не вызывается. Счёт темы это число появлений за окно 90 суток, задача пересчитывает его
// заново: повтор задачи счёт не удваивает, а пропущенная ночь не теряет появлений. Читает сотрудник с уровнем 2 хотя
// бы в одном пространстве, состояние меняет уровень 3; смена состояния пишет журнал аудита той же транзакцией. Кеша нет.
//
// Темы из заголовков обращений (источники ticket и ai_handoff) видит и меняет только сотрудник, которому открыто
// чтение обращений (то же app.is_internal(), что политика hdt_tickets_internal_select, 0021), а не любой с уровнем 2
// в базе знаний: маска данных не снимает имена людей и названия компаний, написанные словами (решение 0234, п. 22).
// Сейчас обращения читает каждая роль сотрудника, поэтому правило никого не отрезает; оно следует за правом чтения
// обращений, если его сузят. Правило держат список, смена состояния и черновик из темы.

export { GAP_SOURCES, GAP_STATUSES, type GapSource, type GapStatus } from '../pref';

/** Окно сборки: счёт темы это появления за последние 90 суток (срок хранения запросов подсказки). */
export const GAP_WINDOW_DAYS = 90;
/** Открытая тема, которую не видели 13 месяцев (срок хранения журнала поиска), удаляется. */
export const GAP_KEEP_MONTHS = 13;
/** Строк одного источника за сборку (журнал поиска: разных запросов), при большем числе берутся последние. */
export const GAP_SOURCE_ROWS_MAX = 20_000;
/** Строк в списке. */
export const GAPS_LIST_MAX = 200;
/** Периоды фильтра списка, суток. */
export const GAP_PERIODS = [7, 30, 90] as const;
export type GapPeriod = (typeof GAP_PERIODS)[number];
const UPSERT_BATCH = 500;
const DAY_MS = 86_400_000;

export type GapRow = {
  gapId: string;
  topic: string;
  source: GapSource;
  moduleId: string | null;
  locale: Locale;
  count: number;
  lastSeenOn: Date;
  status: GapStatus;
  /** Номер статьи темы, если она создана и видна сотруднику. */
  articleNumber: number | null;
  examples: string[];
};

const listInput = z.strictObject({
  q: z.string().trim().max(100).optional(),
  source: z.enum(GAP_SOURCES).optional(),
  moduleId: z.uuid().nullable().optional(),
  locale: z.enum(['ru','uz','en']).optional(),
  periodDays: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
  status: z.enum(GAP_STATUSES).default('open'),
});
/** Сотрудник ставит "Не нужно" (closed) и открывает снова (open); planned ставит только создание черновика. */
const statusInput = z.strictObject({ gapId: z.uuid(), status: z.enum(['open', 'closed']) });
const draftInput = z.strictObject({
  gapId: z.uuid(),
  /** Первая строка заметки для сотрудников на языке интерфейса (messages, agent.kb.gaps.noteLead). */
  noteLead: z.string().trim().min(1).max(200),
  /** Запасная заготовка, если строки шаблона по умолчанию нет (как у "Новой статьи"). */
  doc: solutionDocSchema.optional(),
});

const toLocale = (value: string): Locale => (isLocale(value) ? value : 'ru');

/** Источники, темы которых взяты из заголовков обращений. */
const TICKET_SOURCES: readonly GapSource[] = ['ticket', 'ai_handoff'];

type Rights = { read: boolean; decide: boolean; sources: GapSource[] };

/**
 * Права сотрудника в транзакции актора: уровни тем же app.kb_spaces, что политики hdk_gaps; право читать обращения
 * тем же app.is_internal(), что политика hdt_tickets_internal_select (0021). sources: источники тем, которые ему видны.
 */
async function rightsTx(tx: Tx): Promise<Rights> {
  const rows = await tx.execute<{ read: boolean | null; decide: boolean | null; tickets: boolean | null }>(
    sql`select cardinality(app.kb_spaces(${KB_LEVELS.author})) > 0 as read, cardinality(app.kb_spaces(${KB_LEVELS.reviewer})) > 0 as decide, app.is_internal() as tickets`,
  );
  const read = rows.rows[0]?.read === true;
  const tickets = rows.rows[0]?.tickets === true;
  const sources = read ? GAP_SOURCES.filter((source) => tickets || !TICKET_SOURCES.includes(source)) : [];
  return { read, decide: rows.rows[0]?.decide === true, sources };
}

/** Видит ли сотрудник список пробелов (уровень 2 хотя бы в одном пространстве) и меняет ли состояние (уровень 3). */
export async function gapRights(ctx: StaffContext): Promise<{ read: boolean; decide: boolean }> {
  if (ctx?.actor?.type !== 'staff') return { read: false, decide: false };
  const { read, decide } = await withActor(ctx.actor, rightsTx);
  return { read, decide };
}

/**
 * Источники тем, видимые сотруднику, в порядке GAP_SOURCES: без уровня 2 пусто; темы из заголовков обращений только
 * у того, кто читает обращения. Экран показывает фильтр только по ним.
 */
export async function gapSources(ctx: StaffContext): Promise<GapSource[]> {
  if (ctx?.actor?.type !== 'staff') return [];
  return (await withActor(ctx.actor, rightsTx)).sources;
}

/** Появления тем за окно из трёх источников, текст уже после маски данных. */
async function collectHits(system: SystemActor, since: Date, now: Date): Promise<TopicHit[]> {
  const hits: TopicHit[] = [];
  const { searches, misses } = await withActor(system, async (tx) => ({
    // Пустые выдачи сводятся в SQL по тексту, языку и "посетитель": предел считает разные запросы, а не строки, и
    // окно 90 суток не сжимается до последних дней при частых поисках (план HDK2, М25).
    searches: await tx
      .select({
        text: kbSearchLog.queryClean,
        locale: kbSearchLog.locale,
        visitor: sql<boolean>`${kbSearchLog.actorKind} = 'public'`,
        on: sql<Date>`max(${kbSearchLog.createdOn})`.mapWith(kbSearchLog.createdOn),
        count: sql<number>`count(*)::int`,
      })
      .from(kbSearchLog)
      .where(and(eq(kbSearchLog.resultsCount, 0), gte(kbSearchLog.createdOn, since)))
      .groupBy(kbSearchLog.queryClean, kbSearchLog.locale, sql`${kbSearchLog.actorKind} = 'public'`)
      .orderBy(desc(sql`max(${kbSearchLog.createdOn})`))
      .limit(GAP_SOURCE_ROWS_MAX),
    misses: await tx
      .select({ text: kbSuggestMisses.queryText, locale: kbSuggestMisses.locale, moduleId: kbSuggestMisses.moduleId, on: kbSuggestMisses.modifiedOn })
      .from(kbSuggestMisses)
      .where(gte(kbSuggestMisses.modifiedOn, since))
      .orderBy(desc(kbSuggestMisses.modifiedOn))
      .limit(GAP_SOURCE_ROWS_MAX),
  }));
  // Видимость агенту только у поиска посетителя: у клиента организация неизвестна (решение 0259, уточнение 11).
  for (const row of searches) hits.push({ source: 'search', text: row.text, locale: row.locale, moduleId: null, on: row.on, visitor: row.visitor, count: row.count });
  for (const row of misses) hits.push({ source: 'search', text: row.text, locale: row.locale, moduleId: row.moduleId, on: row.on });

  // Обращения, решённые без статьи. Обращение, из которого уже выросла статья (hdk_article_sources), пробелом не считается.
  const tickets = await unsolvedTopics(system, since);
  const grown = new Set<string>();
  for (let i = 0; i < tickets.length; i += 1000) {
    const ids = tickets.slice(i, i + 1000).map((t) => t.ticketId);
    const rows = await withActor(system, (tx) => tx.selectDistinct({ ticketId: kbArticleSources.ticketId }).from(kbArticleSources).where(inArray(kbArticleSources.ticketId, ids)));
    for (const row of rows) grown.add(row.ticketId);
  }
  for (const t of tickets) if (!grown.has(t.ticketId)) hits.push({ source: 'ticket', text: maskQuery(t.title), locale: toLocale(t.locale), moduleId: t.moduleId, on: t.on });

  // Передачи помощника "нет решения": вопросом считается заголовок обращения.
  const handoffs = await noSolutionHandoffs(system, since);
  const titles = await ticketTopics(system, handoffs.map((h) => h.ticketId));
  for (const h of handoffs) {
    const ticket = titles.get(h.ticketId);
    if (ticket) hits.push({ source: 'ai_handoff', text: maskQuery(ticket.title), locale: toLocale(ticket.locale), moduleId: ticket.moduleId, on: h.on });
  }
  // Появление позже момента сборки (часы базы и процесса расходятся) в окно не входит.
  return hits.filter((hit) => hit.on.getTime() <= now.getTime() + 60_000);
}

/**
 * Ночная задача kb.gaps: пересчитать темы за окно 90 суток. Тема, которой нет в базе, появляется открытой; у известной
 * обновляются текст, счёт, примеры и дата, состояние и статья не трогаются ("Не нужно" остаётся закрытым). Тема,
 * которой нет в окне, остаётся как была; открытая тема, которую не видели 13 месяцев, удаляется. Отвечает числом тем
 * в окне по источникам.
 */
export async function collectGaps(system: SystemActor, now: Date = new Date()): Promise<{ search: number; ticket: number; aiHandoff: number }> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const since = new Date(now.getTime() - GAP_WINDOW_DAYS * DAY_MS);
  const groups: TopicGroup[] = groupTopics(await collectHits(system, since, now));
  const stale = new Date(now);
  stale.setMonth(stale.getMonth() - GAP_KEEP_MONTHS);
  await withActor(system, async (tx) => {
    for (let i = 0; i < groups.length; i += UPSERT_BATCH) {
      await tx
        .insert(kbGaps)
        .values(groups.slice(i, i + UPSERT_BATCH).map((g) => ({ source: g.source, moduleId: g.moduleId, topicKey: g.topicKey, topic: g.topic, locale: g.locale, examples: g.examples, count: g.count, lastSeenOn: g.lastSeenOn, agentVisible: g.agentVisible })))
        .onConflictDoUpdate({
          target: [kbGaps.source, kbGaps.topicKey, kbGaps.moduleId],
          set: { topic: sql`excluded.topic`, locale: sql`excluded.locale`, examples: sql`excluded.examples`, count: sql`excluded.count`, lastSeenOn: sql`excluded.last_seen_on`, agentVisible: sql`excluded.agent_visible` },
        });
    }
    await tx.delete(kbGaps).where(and(eq(kbGaps.status, 'open'), lt(kbGaps.lastSeenOn, stale)));
  });
  const of = (source: GapSource) => groups.filter((g) => g.source === source).length;
  return { search: of('search'), ticket: of('ticket'), aiHandoff: of('ai_handoff') };
}

/**
 * Список пробелов: фильтры по источнику, модулю, периоду (когда тему видели последний раз) и состоянию, порядок по
 * частоте. Сотрудник с уровнем 2 хотя бы в одном пространстве, иначе "нет прав".
 */
export async function listGaps(ctx: StaffContext, input: unknown): Promise<GapRow[]> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const data = parseOrThrow(listInput, input ?? {});
  return withActor(ctx.actor, async (tx) => {
    const rights = await rightsTx(tx);
    if (!rights.read) throw new HdkError('forbidden');
    const since = sql`now() - make_interval(days => ${data.periodDays})`;
    const rows = await tx
      .select({
        gapId: kbGaps.gapId,
        topic: kbGaps.topic,
        source: kbGaps.source,
        moduleId: kbGaps.moduleId,
        locale: kbGaps.locale,
        count: kbGaps.count,
        lastSeenOn: kbGaps.lastSeenOn,
        status: kbGaps.status,
        articleNumber: kbArticles.number,
        examples: kbGaps.examples,
      })
      .from(kbGaps)
      // Статья темы видна по политикам статей: в пространстве с уровнем 0 номера нет.
      .leftJoin(kbArticles, eq(kbArticles.articleId, kbGaps.articleId))
      .where(
        and(
          eq(kbGaps.status, data.status),
          data.q ? searchText(sql`concat_ws(' ',${kbGaps.topic},${kbGaps.source},${kbArticles.number})`,data.q) : undefined,
          gte(kbGaps.lastSeenOn, since),
          inArray(kbGaps.source, rights.sources),
          data.source ? eq(kbGaps.source, data.source) : undefined,
          data.moduleId === null ? sql`${kbGaps.moduleId} is null` : data.moduleId ? eq(kbGaps.moduleId, data.moduleId) : undefined,
          data.locale ? eq(kbGaps.locale, data.locale) : undefined,
        ),
      )
      .orderBy(desc(kbGaps.count), desc(kbGaps.lastSeenOn), kbGaps.gapId)
      .limit(GAPS_LIST_MAX);
    return rows;
  });
}

/** Строка темы под блокировкой. Нет строки, прав на чтение или тема источника, который сотруднику не виден: "не найдено". */
async function lockGapTx(tx: Tx, gapId: string, sources: readonly GapSource[]) {
  if (sources.length === 0) throw new HdkError('not_found');
  const [gap] = await tx
    .select()
    .from(kbGaps)
    .where(and(eq(kbGaps.gapId, gapId), inArray(kbGaps.source, [...sources])))
    .limit(1)
    .for('update');
  if (!gap) throw new HdkError('not_found');
  return gap;
}

/**
 * "Не нужно" (closed) и возврат в открытые (open). Сотрудник с уровнем 3 хотя бы в одном пространстве. Журнал аудита
 * kb.gap_status_changed той же транзакцией; то же состояние повторно: без записи.
 */
export async function setGapStatus(ctx: StaffContext, input: unknown): Promise<void> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const data = parseOrThrow(statusInput, input);
  await withActor(ctx.actor, async (tx) => {
    const rights = await rightsTx(tx);
    if (!rights.decide) throw new HdkError('forbidden');
    const gap = await lockGapTx(tx, data.gapId, rights.sources);
    if (gap.status === data.status) return;
    // Возврат в открытые снимает статью темы: по теме снова можно создать черновик.
    const changed = await tx
      .update(kbGaps)
      .set({ status: data.status, ...(data.status === 'open' ? { articleId: null } : {}) })
      .where(eq(kbGaps.gapId, gap.gapId))
      .returning({ gapId: kbGaps.gapId });
    if (changed.length === 0) throw new HdkError('forbidden');
    await writeAudit(tx, { action: 'kb.gap_status_changed', objectType: 'kb_gap', objectId: gap.gapId, diff: { from: gap.status, to: data.status, source: gap.source } });
  });
}

/**
 * "Создать": черновик статьи для клиентов по шаблону решения с темой в заголовке, примеры запросов заметкой для
 * сотрудников, тема получает состояние planned и статью. Нужен уровень 3 хотя бы в одном пространстве (смена
 * состояния) и уровень автора в "Для клиентов" (черновик ложится туда). Тема не открыта: conflict.
 */
export async function draftFromGap(ctx: StaffContext, input: unknown): Promise<{ number: number }> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const actor = ctx.actor;
  const data = parseOrThrow(draftInput, input);
  return withActor(actor, async (tx) => {
    const rights = await rightsTx(tx);
    if (!rights.decide) throw new HdkError('forbidden');
    const gap = await lockGapTx(tx, data.gapId, rights.sources);
    if (gap.status !== 'open') throw new HdkError('conflict');
    await requireLevelInDefault(tx, 'clients', KB_LEVELS.author);
    const article = await createDraftTx(tx, {
      locale: gap.locale,
      title: gap.topic.slice(0, TITLE_MAX),
      audience: 'clients',
      moduleId: gap.moduleId,
      ownerId: actor.userId,
      type: 'solution',
      ...(data.doc ? { doc: data.doc, templateId: 'default' as const } : { templateId: 'default' }),
    });
    const examples = gap.examples.length > 0 ? gap.examples : [gap.topic];
    const body = [data.noteLead, ...examples.map((text) => `- ${text}`)].join('\n');
    const noteId = await insertNoteTx(tx, article.articleId, body);
    await writeAudit(tx, { action: 'kb.staff_note_saved', objectType: 'kb_staff_note', objectId: noteId, diff: { number: article.number, created: true, length: [...body].length } });
    const changed = await tx.update(kbGaps).set({ status: 'planned', articleId: article.articleId }).where(eq(kbGaps.gapId, gap.gapId)).returning({ gapId: kbGaps.gapId });
    if (changed.length === 0) throw new HdkError('forbidden');
    await writeAudit(tx, { action: 'kb.gap_status_changed', objectType: 'kb_gap', objectId: gap.gapId, diff: { from: gap.status, to: 'planned', source: gap.source, number: article.number } });
    return { number: article.number };
  });
}
