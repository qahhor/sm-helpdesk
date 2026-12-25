import 'server-only';
import { createHmac } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { ClientActor, StaffActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { env } from '@/env';
import { LOCALES, type Locale } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { consumeClientRateLimits, noteIsolationDrop, pendingEntities, type StaffContext } from '@/modules/hdc/api';
import { RATE_RULES } from './rate-rules';
import { type TicketSearchKey, ticketSearchKey, ticketSearchKeyFor } from '@/modules/hdt/api/solution-source';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { readerLocales } from '../core/reader';
import { hybridSearchTx, publishedForArticleTx } from '../core/search';
import { typesenseWords } from '../core/word-search';
import { noteSuggestOutcome } from './misses';
import { EmbeddingUnavailableError, getEmbedder } from '../embeddings';
import { embeddingQueryText } from '../embeddings/query-text';
import { HdkError } from '../error';
import { type ArticleType, CLIENT_AUDIENCES, isListedType, KB_AUDIENCES, type KbAudience, ORG_COUNT_MIN, QUERY_EMBED_TIMEOUT_MS, SHOWN_PER_SESSION_MAX, SUGGEST_QUERY_MAX, SUGGEST_QUERY_MIN } from '../pref';
import { type ExactHit, rankHits, type RankedHit } from '../ranking';
import { kbDeflectionEvents, kbErrorSignatures, kbPublished, kbSignatureOrgs } from '../schema';
import { resolveErrorSignature } from './signature-text';

// Модуль hdk, слой api: подсказка решений и связанные решения (план M5, задача 10; ТЗ 11.6, FR-SOL-08..14, FR-AG-05,
// решения 5, 8, 12, 13, 17).
//
// Поиск идёт в транзакции актора: клиенту политики RLS отдают только строки индекса и копии с аудиторией public и
// clients (CLIENT_AUDIENCES, веха K0, решение 0190), сотруднику ещё и internal. Текст запроса за пределы сервера не уходит (вектор считает локальный TEI) и не хранится:
// исход подсказки помнит только HMAC запроса. Сервис векторов не ответил за 150 мс: подсказка идёт по сигнатуре и
// словам, событие в журнале, форма работает. Клиент не читает сигнатуры, организации сигнатур и исходы: точное
// совпадение, число организаций и исход пишет и читает система, клиенту уходит только число и только от трёх.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.suggest', wide: 'self' };

// Диагностика FR-SOL-14 передаёт подписчику только длительность и имя этапа.
// parallel измеряет всё ожидание параллельных ветвей, их длительности не складываются.
const stages = channel('hdk.suggest.stage');
type Stage = 'rateLimits' | 'resolveErrorSignature' | 'parallel' | 'queryVector' | 'exactMatch'
  | 'typesenseWords' | 'hybridSearchTx' | 'noteShown' | 'noteSuggestOutcome';
function timed<T>(stage: Stage, run: () => Promise<T>): Promise<T> {
  if (!stages.hasSubscribers) return run();
  const started = performance.now();
  return run().finally(() => stages.publish({ stage, ms: performance.now() - started }));
}

// rateLimits включает ожидание соединения и завершение общей транзакции.
// Внутри него perUser и perOrg показывают время отдельных команд.
function consumeSuggestLimits(actor: ClientActor) {
  return timed('rateLimits', () => consumeClientRateLimits(
    'kb-suggest', actor, RATE_RULES.kbSuggestPerUser, RATE_RULES.kbSuggestPerOrg,
    stages.hasSubscribers ? (stage, ms) => stages.publish({ stage, ms }) : undefined,
  ));
}

/** Цепочка языков FR-SOL-10: язык пользователя, затем запасные, как у страниц справки (решение 0513). */
export function localeChain(locale: Locale): Locale[] {
  return readerLocales(locale);
}

export type SearchMode = 'hybrid' | 'words';
export type FoundSolution = RankedHit & { orgCount: number | null };

/**
 * listedOnly: без видов из UNLISTED_TYPES (фрагмент для AI; веха K4, решение владельца 0229, п. 3). Так ищут подсказки
 * клиента в форме и виджете; первая линия и связанные решения сотрудника видят все виды.
 */
type SearchInput = { text: string; signature: string | null; moduleId: string | null; locale: Locale; audiences: readonly KbAudience[]; listedOnly?: boolean };
type Usage = 'live' | 'preview';

/**
 * Вектор запроса не дольше 150 мс; иначе null и событие в журнале без текста (решение 5). Узбекская кириллица перед
 * векторизацией переводится в латиницу новой записи, которой написаны статьи (план IMP1, решение 4).
 */
export async function queryVector(text: string): Promise<number[] | null> {
  const started = performance.now();
  try {
    const [vector] = await getEmbedder().embed([embeddingQueryText(text)], { timeoutMs: QUERY_EMBED_TIMEOUT_MS });
    return vector ?? null;
  } catch (error) {
    logEvent('warn', 'kb.suggest_embedder_unavailable', {
      reason: error instanceof EmbeddingUnavailableError ? error.reason : 'error',
      ms: Math.round(performance.now() - started),
    });
    return null;
  }
}

/** Точное совпадение сигнатуры: решение привязано к сигнатуре и видно актору; число организаций для клиента. */
async function exactMatch(actor: ClientActor | StaffActor, signature: string, locales: readonly Locale[], audiences: readonly KbAudience[], usage: Usage): Promise<{ hit: ExactHit | null; orgCount: number }> {
  const row = await withActor({ ...SYSTEM, wide: 'cross' }, async (tx) => {
    const [found] = await tx
      .select({ signatureId: kbErrorSignatures.signatureId, articleId: kbErrorSignatures.articleId, orgCount: kbErrorSignatures.orgCount })
      .from(kbErrorSignatures)
      .where(eq(kbErrorSignatures.signature, signature))
      .limit(1);
    if (!found) return null;
    if (actor.type !== 'client' || usage === 'preview') return found;
    // Организация клиента встретила эту ошибку (решение 8): число считается по различным организациям. Пересчёт только
    // при новой организации: повторные запросы не пишут строку сигнатуры, при массовом сбое она не становится точкой
    // блокировок (HDK1 М7, решение 0513). xmax = 0 у строки, вставленной этим запросом.
    const [seen] = await tx
      .insert(kbSignatureOrgs)
      .values({ signatureId: found.signatureId, orgId: actor.orgId })
      .onConflictDoUpdate({ target: [kbSignatureOrgs.signatureId, kbSignatureOrgs.orgId], set: { lastSeenOn: sql`now()` } })
      .returning({ inserted: sql<boolean>`(xmax = 0)` });
    if (!seen?.inserted) return found;
    const [counted] = await tx
      .update(kbErrorSignatures)
      .set({ orgCount: sql`(select count(*) from ${kbSignatureOrgs} where ${kbSignatureOrgs.signatureId} = ${found.signatureId})::int` })
      .where(eq(kbErrorSignatures.signatureId, found.signatureId))
      .returning({ orgCount: kbErrorSignatures.orgCount });
    return { ...found, orgCount: counted?.orgCount ?? found.orgCount };
  });
  if (!row?.articleId) return { hit: null, orgCount: row?.orgCount ?? 0 };
  // Видимость решения проверяет политика актора: внутреннее и архивное клиенту не найдётся.
  const articleId = row.articleId;
  const hit = await withActor(actor, (tx) => publishedForArticleTx(tx, articleId, locales, audiences));
  return { hit, orgCount: row.orgCount };
}

/**
 * Проверка после (план W6, решение 2): решение, которое Typesense дал клиенту, а политика не отдала. Если копия
 * решения внутренняя и строка очереди индекса по нему не ждёт, фильтр ключа сломан: событие и сигнал search_isolation.
 * Решение, ставшее внутренним секунды назад (очередь ещё не разобрана), сигналом не считается.
 */
async function noteSolutionDrops(words: readonly { refId: string; locale: Locale }[], hits: readonly { articleId: string; locale: Locale }[], usage: Usage): Promise<void> {
  const seen = new Set(hits.map((h) => `${h.articleId}_${h.locale}`));
  const dropped = [...new Set(words.filter((w) => !seen.has(`${w.refId}_${w.locale}`)).map((w) => w.refId))];
  if (dropped.length === 0) return;
  const internal = await withActor(SYSTEM, (tx) =>
    tx.selectDistinct({ articleId: kbPublished.articleId }).from(kbPublished).where(and(inArray(kbPublished.articleId, dropped), eq(kbPublished.audience, 'internal'))),
  );
  if (internal.length === 0) return;
  const pending = await pendingEntities(SYSTEM, 'solution', internal.map((r) => r.articleId));
  const count = internal.filter((r) => !pending.has(r.articleId)).length;
  if (usage === 'live') await noteIsolationDrop('solutions', count);
  else if (count) throw new Error('Нарушение изоляции при оценке поиска решений');
}

/**
 * Поиск решений по разделу 11.6 от имени актора: точная сигнатура, слова, триграммы, смысл; не больше трёх уверенных.
 * Вызывают подсказка клиента и блок "Связанные решения" сотрудника.
 */
export async function searchSolutions(actor: ClientActor | StaffActor, input: SearchInput, usage: Usage = 'live'): Promise<{ items: FoundSolution[]; mode: SearchMode }> {
  return searchWithSignature(actor, input, usage);
}

async function searchWithSignature(actor: ClientActor | StaffActor,
  input: Omit<SearchInput, 'signature'> & { signature: string | null | Promise<string | null> },
  usage: Usage): Promise<{ items: FoundSolution[]; mode: SearchMode }> {
  const locales = localeChain(input.locale);
  // Одно слово не описание проблемы: по нему находится всё подряд (FR-SOL-09). Точное совпадение сигнатуры остаётся.
  const words = input.text.match(/[\p{L}\p{N}]{2,}/gu)?.length ?? 0;
  // Слова ищет Typesense (план W6, задача 6): опечатки, синонимы, свёртка письменности; смысл остаётся в pgvector.
  // Не ответил: прежние списки SQL (полнотекстовый и триграммы).
  // Ключ сотрудника цели solutions ограничен аудиториями clients и internal; связанные статьи сотрудника ищут и
  // публичные (веха K4, задача 12), поэтому берут ключ цели kb: пространства сотрудника без отбора аудитории.
  // Аудиторию всё равно отбирает запрос под RLS (hybridSearchTx).
  const purpose = actor.type === 'staff' && input.audiences.includes('public') ? 'kb' : 'solutions';
  // Смысл, точная сигнатура и слова друг от друга не зависят: идут параллельно (аудит удобства 06.12.2026, П5;
  // решение 0319). Раньше пределы ожидания векторизации и Typesense складывались. Гибридный поиск ждёт обоих.
  // Только точное совпадение ждёт сигнатуру. Сетевые ветки стартуют вне withActor,
  // транзакция сопоставления шаблонов освобождает соединение сразу после своего SQL.
  const findExact = (signature: string | null) => signature
    ? timed('exactMatch', () => exactMatch(actor, signature, locales, input.audiences, usage))
    : { hit: null, orgCount: 0 };
  const [vector, exact, tsWords] = await timed('parallel', () => Promise.all([
    words < 2 ? null : timed('queryVector', () => queryVector(input.text)),
    input.signature instanceof Promise ? input.signature.then(findExact) : findExact(input.signature),
    // Скрытые виды (фрагмент для AI) отбирает уже Typesense: иначе они занимают места списка слов (находка B-M6).
    words < 2 ? null : timed('typesenseWords', () => typesenseWords(actor, purpose, input.text, locales, {
      listedOnly: input.listedOnly === true, preview: usage === 'preview',
    })),
  ]));
  // Скрытые виды отбрасываются до отбора трёх: фрагмент не занимает место статьи для чтения в подсказке.
  const listed = (type: ArticleType | undefined) => !input.listedOnly || (type !== undefined && isListedType(type));
  const exactHit = exact.hit && listed(exact.hit.type) ? exact.hit : null;
  const listedOnly = actor.type === 'client' && input.listedOnly === true;
  const clientSuggestion = listedOnly && !exactHit;
  const hits =
    words < 2 ? [] : await withActor(actor, tx => timed('hybridSearchTx', () =>
      hybridSearchTx(tx, { text: input.text, vector, locales, audiences: input.audiences, listedOnly, clientSuggestion,
        ...(tsWords ? { words: tsWords } : {}) })));
  if (actor.type === 'client' && tsWords) await noteSolutionDrops(tsWords, hits, usage);
  const ranked = rankHits(
    hits.filter((hit) => listed(hit.type)),
    { exact: exactHit, moduleId: input.moduleId, locales, ...(listedOnly ? { queryText: input.text } : {}) },
  );
  return {
    items: ranked.map((item) => ({ ...item, orgCount: item.exact && exact.orgCount >= ORG_COUNT_MIN ? exact.orgCount : null })),
    mode: vector ? 'hybrid' : 'words',
  };
}

// --- Подсказка на форме нового обращения (экран 8.3) ---

const suggestInput = z.strictObject({
  text: z.string().max(SUGGEST_QUERY_MAX),
  sessionId: z.uuid(),
  locale: z.enum(LOCALES),
  moduleId: z.uuid().nullable().optional(),
});

/** Решение в подсказке клиента: только то, что нужно ссылке и пометкам. */
export type ClientSuggestion = { number: number; slug: string; title: string; exact: boolean; orgCount: number | null };
export type ClientSuggestResult = { items: ClientSuggestion[]; limited: boolean };

/** Общий отбор для формы, виджета и проверки 15.4. Оценка не регистрирует встречу ошибки.
 * Рабочие обработчики проверяют вход и квоты до вызова, после него записывают показ и исход. */
export async function selectClientSuggestions(actor: ClientActor, input: {
  text: string; locale: Locale; moduleId: string | null;
  description?: string; errorCode?: string | undefined; errorText?: string | undefined;
}, usage: Usage = 'preview') {
  const { text, locale, moduleId, description = text, errorCode, errorText } = input;
  const signature = timed('resolveErrorSignature', () =>
    resolveErrorSignature({ text: description, errorCode, errorText })).then(found => found?.signature ?? null);
  if (text.length < SUGGEST_QUERY_MIN && !(await signature)) return null;
  const result = await searchWithSignature(actor, { text, signature, moduleId, locale, audiences: CLIENT_AUDIENCES, listedOnly: true }, usage);
  return { ...result, signature: await signature };
}

/** HMAC запроса с ключом, выведенным из ENCRYPTION_KEY (решение 12): текст запроса не хранится. */
function queryHash(text: string): string {
  const key = createHmac('sha256', Buffer.from(env.ENCRYPTION_KEY, 'base64')).update('hdk:deflection-query').digest();
  return createHmac('sha256', key).update(text.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');
}

/**
 * Строка исходов на сессию формы (решение 12): создаётся при первом показе с исходом left, при следующих показах к
 * показанным решениям добавляются новые (все решения сессии, а не последний показ: 0057, I6c) и обновляется HMAC
 * запроса. Чужую сессию (другой пользователь или организация) не трогает. Показ решения в сессии считается в его
 * счётчике один раз.
 */
async function noteShown(actor: ClientActor, sessionId: string, input: { text: string; signature: string | null; articleIds: string[]; zone?: 'portal' | 'widget' }): Promise<void> {
  // При двух первых показах SELECT FOR UPDATE не блокировал отсутствующую строку.
  // PostgreSQL 18 возвращает OLD после разрешения конфликта. Для чужой сессии
  // RETURNING пуст, для первой вставки OLD равен NULL. Считаем до обрезки списка.
  const ids = sql.param(input.articleIds);
  await withActor(SYSTEM, tx => tx.execute(sql`
    with saved as (
      insert into hdk_deflection_events as e
        (org_id, user_id, session_id, zone, query_hash, signature, shown_article_ids)
      values (${actor.orgId}, ${actor.userId}, ${sessionId}, ${input.zone ?? 'portal'},
              ${queryHash(input.text)}, ${input.signature}, ${ids}::uuid[])
      on conflict (session_id) do update set
        query_hash = excluded.query_hash,
        signature = excluded.signature,
        shown_article_ids = (
          select merged[greatest(1, cardinality(merged) - ${SHOWN_PER_SESSION_MAX}::int + 1):]
            from (select e.shown_article_ids || array(
                    select id from unnest(excluded.shown_article_ids) with ordinality as incoming(id, pos)
                     where id <> all(e.shown_article_ids) order by pos
                  ) as merged) additions
        )
      where e.org_id = excluded.org_id and e.user_id = excluded.user_id
      returning old.shown_article_ids as previous_ids
    )
    update hdk_articles a set shown_count = a.shown_count + 1
      from saved
     where a.article_id = any(${ids}::uuid[])
       and a.article_id <> all(coalesce(saved.previous_ids, '{}'::uuid[]))
  `));
}

/**
 * Подсказка "Похоже, это уже решали" на /tickets/new (FR-SOL-08..13): запрос от 3 до 500 знаков, 30 в минуту на
 * пользователя и 600 в час на организацию (решение 13). Сверх предела и при коротком запросе блок просто не
 * показывается: форма обращения работает всегда.
 */
export async function suggestForClient(ctx: Pick<ClientContext, 'actor'>, input: unknown): Promise<ClientSuggestResult> {
  const parsed = suggestInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const text = parsed.data.text.trim();
  if (text.length < SUGGEST_QUERY_MIN) return { items: [], limited: false };
  if (!(await consumeSuggestLimits(ctx.actor)).allowed) return { items: [], limited: true };
  const { sessionId, locale, moduleId = null } = parsed.data;
  const selected = await selectClientSuggestions(ctx.actor, { text, locale, moduleId }, 'live');
  if (!selected) return { items: [], limited: false };
  const { items, signature } = selected;
  if (items.length > 0) await timed('noteShown', () => noteShown(ctx.actor, sessionId, { text, signature, articleIds: items.map(i => i.articleId) }));
  await timed('noteSuggestOutcome', () => noteSuggestOutcome(ctx.actor, { sessionId, text, locale, moduleId, found: items.length > 0 }));
  return { items: items.map(({ number, slug, title, exact, orgCount }) => ({ number, slug, title, exact, orgCount })), limited: false };
}

// --- Подсказка в виджете (план M6, задача 5; экран "Панель виджета внутри Smartup", решение 10) ---

const widgetSuggestInput = z.strictObject({
  text: z.string().max(SUGGEST_QUERY_MAX),
  sessionId: z.uuid(),
  locale: z.enum(LOCALES),
  moduleId: z.uuid().nullable().optional(),
  errorCode: z.string().max(64).optional(),
  errorText: z.string().max(2000).optional(),
});

/**
 * Подсказка в панели виджета: "Мы знаем эту ошибку" и "Похоже, это уже решали". Тот же поиск, те же пределы и счётчики,
 * что на портале (решение 14). Сигнатура из кода и текста ошибки подсказки хозяина, иначе из описания (решение 0055);
 * модуль в сигнатуру не входит, а даёт множитель 1.1 (решение 10). Точное совпадение ищется и без описания: ошибка
 * пришла из Smartup, клиент ещё ничего не написал. Исход пишется с зоной widget.
 */
export async function suggestForWidget(ctx: Pick<ClientContext, 'actor'>, input: unknown): Promise<ClientSuggestResult> {
  const parsed = widgetSuggestInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  const described = data.text.trim();
  const text = (described.length >= SUGGEST_QUERY_MIN ? described : (data.errorText ?? '').trim()).slice(0, SUGGEST_QUERY_MAX);
  // Без текста и без ошибки искать нечего: предел не расходуется.
  if (text.length < SUGGEST_QUERY_MIN && !data.errorCode?.trim() && !data.errorText?.trim()) return { items: [], limited: false };
  // Предел до сигнатуры: сопоставление с шаблонами знаний из кода идёт в базе (независимая проверка M8c, находка C1).
  if (!(await consumeSuggestLimits(ctx.actor)).allowed) return { items: [], limited: true };
  const selected = await selectClientSuggestions(ctx.actor, {
    text, locale: data.locale, moduleId: data.moduleId ?? null, description: described,
    errorCode: data.errorCode, errorText: data.errorText,
  }, 'live');
  if (!selected) return { items: [], limited: false };
  const { items, signature } = selected;
  if (items.length > 0) await timed('noteShown', () => noteShown(ctx.actor, data.sessionId, { text, signature, articleIds: items.map((i) => i.articleId), zone: 'widget' }));
  await timed('noteSuggestOutcome', () => noteSuggestOutcome(ctx.actor, { sessionId: data.sessionId, text, locale: data.locale, moduleId: data.moduleId ?? null, found: items.length > 0 }));
  return { items: items.map(({ number, slug, title, exact, orgCount }) => ({ number, slug, title, exact, orgCount })), limited: false };
}

const outcomeInput = z.strictObject({ sessionId: z.uuid() });

/** "Не помогло" в блоке подсказки (решение 12): исход сессии not_helped, если обращение ещё не создано. */
export async function recordSuggestNotHelped(ctx: Pick<ClientContext, 'actor'>, input: unknown): Promise<void> {
  const parsed = outcomeInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  await withActor(SYSTEM, (tx) =>
    tx
      .update(kbDeflectionEvents)
      .set({ outcome: 'not_helped' })
      .where(
        and(
          eq(kbDeflectionEvents.sessionId, parsed.data.sessionId),
          eq(kbDeflectionEvents.userId, ctx.actor.userId),
          eq(kbDeflectionEvents.orgId, ctx.actor.orgId),
          ne(kbDeflectionEvents.outcome, 'ticket_created'),
        ),
      ),
  );
}

/** Обращение создано после показа подсказки (решение 12): исход ticket_created и ссылка на обращение. */
export async function recordSuggestTicket(ctx: Pick<ClientContext, 'actor'>, input: { sessionId: unknown; ticketId: string }): Promise<void> {
  const parsed = outcomeInput.safeParse({ sessionId: input.sessionId });
  if (!parsed.success) return;
  await withActor(SYSTEM, (tx) =>
    tx
      .update(kbDeflectionEvents)
      .set({ outcome: 'ticket_created', ticketId: input.ticketId })
      .where(and(eq(kbDeflectionEvents.sessionId, parsed.data.sessionId), eq(kbDeflectionEvents.userId, ctx.actor.userId), eq(kbDeflectionEvents.orgId, ctx.actor.orgId))),
  );
}

// --- Связанные решения на странице обращения сотрудника (FR-AG-05) ---

/** type: вид статьи (веха K4, задача 12): фрагмент для AI сотрудник видит с пометкой, ссылку на него клиенту не вставить. */
export type RelatedSolution = { number: number; slug: string; title: string; locale: Locale; audience: KbAudience; exact: boolean; type: ArticleType };

/**
 * Статьи по сигнатуре и теме обращения (KB-23; веха K4, задача 12): аудитории public, clients и "только через
 * сотрудника", все виды, включая фрагмент для AI (KB-28: фрагменты видны сотрудникам). Пространства без уровня 1 у
 * сотрудника отсекает политика индекса.
 */
export async function relatedSolutions(ctx: StaffContext, input: unknown): Promise<RelatedSolution[]> {
  const parsed = z.strictObject({ ticketId: z.uuid() }).safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return relatedByKey(ctx, await ticketSearchKey(ctx.actor, { ticketId: parsed.data.ticketId }));
}

/**
 * То же по сведениям, которые страница обращения уже прочитала под тем же актором (аудит удобства 06.12.2026, П3;
 * решение 0319): обращение не перечитывается, статьи ищутся под актором сотрудника, как раньше. Право то же: только
 * сотрудник (ticketSearchKeyFor).
 */
export async function relatedSolutionsFor(ctx: StaffContext, facts: TicketFacts): Promise<RelatedSolution[]> {
  return relatedByKey(ctx, ticketSearchKeyFor(ctx.actor, facts));
}

async function relatedByKey(ctx: StaffContext, key: TicketSearchKey | null): Promise<RelatedSolution[]> {
  if (!key || key.title.trim().length < SUGGEST_QUERY_MIN) return [];
  const locale = (LOCALES as readonly string[]).includes(key.locale) ? (key.locale as Locale) : 'ru';
  const { items } = await searchSolutions(ctx.actor, {
    text: key.title.trim().slice(0, SUGGEST_QUERY_MAX),
    signature: key.errorSignature,
    moduleId: key.moduleId,
    locale,
    audiences: KB_AUDIENCES,
  });
  return items.map(({ number, slug, title, locale: l, audience, exact, type }) => ({ number, slug, title, locale: l, audience, exact, type: type ?? 'solution' }));
}
