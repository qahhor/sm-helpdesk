import 'server-only';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Actor, ClientActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { env } from '@/env';
import { LOCALES, type Locale } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { callAi } from '@/modules/hda/api/run';
import { AI_FIRST_LINE_TIMEOUT_MS } from '@/modules/hda/pref';
import { consumeRateLimit, enqueue, rateKey, readSetting } from '@/modules/hdc/api';
import { orgAiProfile } from '@/modules/hdu/api/orgs';
import { ANSWER_PARTS_MAX, ANSWER_SYSTEM, answerPlan, buildAnswerData, buildClarifyData, CLARIFY_MIN, CLARIFY_SYSTEM, checkClarify, checkPlan, clarifyPlan, cleanQuestion, limitCandidates, limitOffered } from '../answer-plan';
import { type AnswerBlock, answerByTokenTx, articleHitsTx, cleanupAnswersTx, loadPublishedBlocksTx, offeredPartsTx } from '../core/answers';
import { errorCodeOf, HdkError } from '../error';
import type { AnswerPick, KbArticleHit, OfferedPart } from '../kb-search-types';
import { type AnswerLeadId, type AnswerStatus, KB_ANSWER_CLARIFY_SETTING, KB_ANSWER_ENABLED_SETTING, type KbActorKind } from '../pref';
import { type AnswerOfferedRef, kbAnswerCache, kbAnswers, kbPublished, kbSearchLog } from '../schema';
import { type KbSearchInput, searchKbAs } from './kb-search';
import { markSearchAnswer, rateSearchAnswer } from './search-log';

// Модуль hdk, слой api: ответ AI по справке (веха K4, задачи 6 и 7; ТЗ KB-14, KB-46, KB-47, KB-48, K-T7, K-T8, 18.10
// "Ответ AI"; решения 10-15 плана K4; решение владельца 0229; решение 0236).
//
// Порядок. Точка входа (POST /api/kb/answer) ищет части статей от имени спрашивающего, и если нашлось, пишет строку
// hdk_answers без текста статей и ставит задачу kb.answer: ключ модели есть только у фонового процесса (решение 0050).
// Задача заново читает показанные части от имени спрашивающего, один раз вызывает модель (вход только из раздела
// "Что уходит в модель"), сверяет выбор с показанным и пишет выбор. Страница опрашивает GET /api/kb/answer: блоки
// каждый раз заново читаются из hdk_published от имени читателя, поэтому снятая, суженная или изменённая статья даёт
// "ответа нет" и список статей. Текста модели читатель не видит никогда: только блоки статей и связующую фразу из
// утверждённых шаблонов по идентификатору.
//
// Части для ответа даёт узкий интерфейс AnswerPartsFinder: по умолчанию поиск по частям потока А (findAnswerParts),
// тесты могут подставить посев. Актора посетителя этот файл не строит: функции посетителя в api/public.ts.

/** Кто спрашивает: клиент или посетитель. Сотрудник ответов AI по справке не получает. */
export type AnswerReader = Extract<Actor, { type: 'client' | 'public' }>;

/**
 * Найденное для вопроса от имени спрашивающего (поиск по частям, решение 3 плана K4): части для модели (только
 * уверенные совпадения) и статьи выдачи для "ответа нет". Без articles статьи берутся из частей. candidates: лучшая
 * часть найденных без уверенности статей, для уточнения на расплывчатый вопрос (решение 0510).
 */
export type AnswerPartsFinder = (
  reader: AnswerReader,
  input: { text: string; locale: Locale; spaces?: KbSearchInput['spaces'] },
) => Promise<{ parts: OfferedPart[]; candidates?: OfferedPart[]; articles?: KbArticleHit[] }>;
export type AnswerDeps = { findParts: AnswerPartsFinder };

export type { AnswerBlock } from '../core/answers';
export type AnswerView =
  | { status: 'pending' }
  | { status: 'answered'; leadId: AnswerLeadId; blocks: AnswerBlock[]; sources: KbArticleHit[] }
  /** "Возможно, вы о...": 2-3 статьи в порядке модели, заголовки из копий, видимых читателю (решение 0510). */
  | { status: 'clarify'; options: KbArticleHit[]; articles: KbArticleHit[] }
  | { status: 'no_answer' | 'limited'; articles: KbArticleHit[] };
export type AskResult = { status: 'pending'; answerId: string; pollToken: string } | { status: 'no_answer' | 'limited' | 'bot_check'; articles: KbArticleHit[] };

/**
 * Поиск по частям (поток А, решения 3, 13 и 16 плана K4): гибридный поиск от имени спрашивающего вместе с фрагментами
 * для AI, лучшая часть каждой статьи; ответ готовится только по уверенным совпадениям. Текст частей читается из копий,
 * видимых спрашивающему.
 */
export const findAnswerParts: AnswerPartsFinder = async (reader, input) => {
  const { hits, articles } = await searchKbAs(reader, { text: input.text, locale: input.locale, limit: ANSWER_PARTS_MAX, includeUnlisted: true, ...(input.spaces ? { spaces: input.spaces } : {}) });
  const confident = hits.filter((hit) => hit.confident);
  // Кандидаты уточнения нужны, только когда уверенных частей нет: лучшая (первая) часть каждой найденной статьи.
  const best = confident.length > 0 ? [] : hits.filter((hit, index) => hits.findIndex((other) => other.articleId === hit.articleId) === index);
  const [parts, candidates] = await Promise.all([offeredParts(reader, confident), offeredParts(reader, best)]);
  return { parts, candidates, articles };
};
export const DEFAULT_ANSWER_DEPS: AnswerDeps = { findParts: findAnswerParts };

/** Сколько часов после вопроса действует токен опроса (опрос и оценка). */
export const ANSWER_POLL_HOURS = 24;
/** Ответ, не готовый за это время, считается "ответа нет": срок задачи kb.answer 120 секунд, задача без повторов. */
export const ANSWER_PENDING_SEC = 150;
/** Срок сохранённого ответа посетителю (решение 12 плана K4). */
export const ANSWER_CACHE_DAYS = 7;
/** Срок хранения строк ответов, как у журнала поиска. */
export const ANSWER_KEEP_MONTHS = 13;
/** Пределы частоты (решение 14 плана K4): клиент 20 в час (как помощник, ТЗ 14.5), посетитель 5 за 10 минут и 30 в сутки. */
export const KB_ANSWER_CLIENT_RATE = { limit: 20, windowSec: 3600 } as const;
export const KB_ANSWER_PUBLIC_RATE = { limit: 5, windowSec: 600 } as const;
export const KB_ANSWER_PUBLIC_DAY_RATE = { limit: 30, windowSec: 86_400 } as const;
/** Вопрос короче этого после очистки не задаётся модели. */
const QUESTION_MIN = 3;
const MAX_TOKENS = 512;

const SYSTEM: SystemActor = { type: 'system', job: 'kb.answer' };

// article: номер статьи, выбранной в уточнении (решение 0510); ответ готовится только по ней, если она среди найденного.
export const askInput = z.strictObject({ question: z.string().max(2000), locale: z.enum(LOCALES), logId: z.uuid().optional(), article: z.number().int().positive().optional() });
export type AskInput = z.infer<typeof askInput>;
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const readInput = z.strictObject({ answerId: z.uuid(), pollToken: tokenSchema });
const rateInput = z.strictObject({ answerId: z.uuid(), pollToken: tokenSchema, helpful: z.boolean() });

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const kindOf = (reader: AnswerReader): KbActorKind => (reader.type === 'client' ? 'client' : 'public');

/** Ключ сохранённого ответа: HMAC нормализованного вопроса (строчные, "ё" как "е", без знаков) и языка. */
export function answerCacheKey(question: string, locale: Locale): string {
  const key = createHmac('sha256', Buffer.from(env.ENCRYPTION_KEY, 'base64')).update('hdk:answer-cache').digest();
  const normal = cleanQuestion(question)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}*]+/gu, ' ')
    .trim();
  return createHmac('sha256', key).update(`${locale}\n${normal}`).digest('hex');
}

/** Ответ AI включён настройкой kb.answer_enabled (решение владельца 0229). */
export async function answerEnabled(): Promise<boolean> {
  return (await readSetting(KB_ANSWER_ENABLED_SETTING)) === true;
}

/** Уточнение на расплывчатый вопрос включено настройкой kb.answer_clarify_enabled (решение 0510). */
async function clarifyEnabled(): Promise<boolean> {
  return (await readSetting(KB_ANSWER_CLARIFY_SETTING)) === true;
}

/** AI-обработка организации клиента включена (14.3: "никогда не уходит" данные организации с выключенной обработкой). */
async function orgAllowsAi(reader: AnswerReader): Promise<boolean> {
  if (reader.type !== 'client') return true;
  return (await orgAiProfile({ ...SYSTEM, orgId: reader.orgId }, { orgId: reader.orgId, userIds: [] }))?.isAiEnabled === true;
}

/**
 * Будет ли ответ AI этому читателю вообще (решение 0470): настройка kb.answer_enabled и AI-обработка организации
 * клиента. Выдача поиска отдаёт это странице, чтобы та не показывала ожидание ответа, которого не будет. Пределы
 * частоты и расходов здесь не проверяются: они решают на вопросе.
 */
export async function answerAvailable(reader: AnswerReader): Promise<boolean> {
  return (await answerEnabled()) && (await orgAllowsAi(reader));
}

const refsOf = (offered: readonly OfferedPart[]): AnswerOfferedRef[] =>
  offered.map((part) => ({ articleId: part.articleId, locale: part.locale, versionId: part.versionId, part: part.part, blockIds: part.blocks.map((block) => block.id) }));

/**
 * Вопрос после проверок точки входа (частота, проверка "не робот", предел расходов посетителей). Ищет от имени
 * спрашивающего; ничего не нашлось, ответ выключен или организация без AI-обработки: "ответа нет" со статьями, модель не
 * вызывается. Посетителю сохранённый ответ с действующими версиями копий отдаётся без модели. Иначе строка ответа и
 * задача kb.answer.
 *
 * spaces: пространства ответа посетителю (EXT1-4d, решение 0347): общая справка без отдельных справок или одна
 * отдельная справка. Ответ отдельной справки не берётся из кеша ответов общей справки.
 */
export async function askAs(reader: AnswerReader, input: AskInput, deps: AnswerDeps, spaces?: KbSearchInput['spaces']): Promise<AskResult> {
  const question = cleanQuestion(input.question);
  // Строки журнала поиска могло не быть или её удалила очистка: тогда ответ без ссылки на неё (находка B-M2).
  const logId = input.logId ? await existingLogId(input.logId) : null;
  const none = async (articles: KbArticleHit[]): Promise<AskResult> => {
    if (logId) await markSearchAnswer({ logId, answered: false });
    return { status: 'no_answer', articles };
  };
  if ([...question].length < QUESTION_MIN) return none([]);
  // Кеш только общей справки (решение 0347 п. 6, Б3 решения 0513): отдельная справка его не читает и не пишет.
  const sharedHelp = reader.type === 'public' && !spaces?.only;
  // Сохранённый ответ проверяется до поиска (HDK1 М6, решение 0513): попадание не тратит поиск и модель. Выбор в
  // уточнении идёт мимо кеша. Блоки перечитываются от имени посетителя; offered строки это статьи сохранённого ответа,
  // их читатель увидит в "ответа нет", если версия сменится до показа.
  if (sharedHelp && !input.article && (await answerEnabled())) {
    const cached = await cachedAnswer(reader, question, input.locale, spaces?.except ?? []);
    if (cached) {
      const pollToken = randomBytes(32).toString('base64url');
      const offered: AnswerOfferedRef[] = cached.picks.slice(0, ANSWER_PARTS_MAX).map((pick) => ({ ...pick, part: 0 }));
      const [saved] = await withActor({ ...SYSTEM, wide: 'self' }, (tx) =>
        tx
          .insert(kbAnswers)
          .values({
            pollTokenHash: tokenHash(pollToken), questionClean: question, locale: input.locale, actorKind: kindOf(reader), offered, searchLogId: logId, mode: 'answer',
            status: 'answered', leadId: cached.leadId, blockRefs: cached.picks, articleIds: cached.picks.map((p) => p.articleId), fromCache: true, answeredOn: sql`now()`,
          })
          .returning({ answerId: kbAnswers.answerId }),
      );
      if (logId) await markSearchAnswer({ logId, answered: true });
      return { status: 'pending', answerId: saved!.answerId, pollToken };
    }
  }
  const found = await deps.findParts(reader, { text: question, locale: input.locale, ...(spaces ? { spaces } : {}) });
  // Выбор в уточнении (решение 0510): части только выбранной статьи, уверенные или лучшая найденная. Не среди
  // найденного: ответа нет, модель не вызывается.
  const chosen = input.article;
  const fromParts = chosen ? found.parts.filter((part) => part.number === chosen) : found.parts;
  const offered = limitOffered(fromParts.length > 0 || !chosen ? fromParts : (found.candidates ?? []).filter((part) => part.number === chosen));
  const candidates = chosen || offered.length > 0 ? [] : limitCandidates(found.candidates ?? []);
  const shown = offered.length > 0 ? offered : candidates;
  const articles = found.articles ?? (shown.length > 0 ? await withActor(reader, (tx) => articleHitsTx(tx, shown)) : []);
  if (!(await answerEnabled()) || !(await orgAllowsAi(reader))) return none(articles);
  const clarify = offered.length === 0 && candidates.length >= CLARIFY_MIN && (await clarifyEnabled());
  if (offered.length === 0 && !clarify) return none(articles);
  const pollToken = randomBytes(32).toString('base64url');
  const row = { pollTokenHash: tokenHash(pollToken), questionClean: question, locale: input.locale, actorKind: kindOf(reader), offered: refsOf(clarify ? candidates : offered), searchLogId: logId, mode: clarify ? ('clarify' as const) : ('answer' as const) };
  // Уточнение не сохраняется в ответах посетителям: сохранённый ответ бывает только ответом блоками статей.
  const shared = sharedHelp && !clarify;
  const [saved] = await withActor({ ...SYSTEM, wide: 'self' }, (tx) => tx.insert(kbAnswers).values(row).returning({ answerId: kbAnswers.answerId }));
  const answerId = saved!.answerId;
  // Идентификаторы клиента живут только в данных задачи (решение 11 плана K4): в строке ответа их нет.
  // cache: ответ пишется в кеш общей справки только по вопросу из общей справки (Б3 решения 0513).
  // except: пространства отдельных справок, их статьи сохранённый ответ общей справки не отдаёт (проверка в задаче, М5).
  // Данные задачи только простые значения: список строкой через запятую.
  const except: Record<string, string> = shared && spaces?.except?.length ? { except: spaces.except.join(',') } : {};
  await enqueue('kb.answer', { answerId, ...(reader.type === 'client' ? { userId: reader.userId, orgId: reader.orgId } : {}), ...(shared ? { cache: true, ...except } : {}) });
  return { status: 'pending', answerId, pollToken };
}

/** Идентификатор строки журнала поиска, если строка есть (читает система: у читателя чтения журнала нет). */
async function existingLogId(logId: string): Promise<string | null> {
  const [row] = await withActor({ ...SYSTEM, wide: 'portal' }, (tx) => tx.select({ logId: kbSearchLog.logId }).from(kbSearchLog).where(eq(kbSearchLog.logId, logId)).limit(1));
  return row?.logId ?? null;
}

/**
 * Сохранённый ответ посетителю с действующими версиями: блоки читаются от имени посетителя. Устаревший удаляется, как и
 * запись со статьёй пространства отдельной справки (except): общая справка её не отдаёт (Б3 решения 0513).
 */
async function cachedAnswer(reader: AnswerReader, question: string, locale: Locale, except: readonly string[]): Promise<{ leadId: AnswerLeadId; picks: AnswerPick[] } | null> {
  const questionHash = answerCacheKey(question, locale);
  const [entry] = await withActor({ ...SYSTEM, wide: 'portal' }, (tx) =>
    tx
      .select({ cacheId: kbAnswerCache.cacheId, leadId: kbAnswerCache.leadId, picks: kbAnswerCache.blockRefs })
      .from(kbAnswerCache)
      .where(and(eq(kbAnswerCache.questionHash, questionHash), eq(kbAnswerCache.locale, locale), sql`${kbAnswerCache.expiresOn} > now()`))
      .limit(1),
  );
  if (!entry) return null;
  const [blocks, foreign] = await withActor(reader, async (tx) => [
    await loadPublishedBlocksTx(tx, entry.picks),
    except.length > 0
      ? await tx
          .select({ articleId: kbPublished.articleId })
          .from(kbPublished)
          .where(and(inArray(kbPublished.articleId, entry.picks.map((pick) => pick.articleId)), inArray(kbPublished.spaceId, [...except])))
          .limit(1)
      : [],
  ] as const);
  if (blocks.length > 0 && foreign.length === 0) return { leadId: entry.leadId, picks: entry.picks };
  await withActor({ ...SYSTEM, wide: 'portal' }, (tx) => tx.delete(kbAnswerCache).where(eq(kbAnswerCache.cacheId, entry.cacheId)));
  return null;
}

/** Вопрос клиента (POST /api/kb/answer, zone=portal или widget): предел 20 в час на пользователя. */
export async function askQuestion(actor: ClientActor, input: unknown, deps: AnswerDeps = DEFAULT_ANSWER_DEPS): Promise<AskResult> {
  if (actor?.type !== 'client') throw new HdkError('forbidden');
  const parsed = askInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const limit = await consumeRateLimit(rateKey('kb-answer:user', actor.userId), KB_ANSWER_CLIENT_RATE);
  if (!limit.allowed) return { status: 'limited', articles: [] };
  return askAs(actor, parsed.data, deps);
}

type AnswerRow = typeof kbAnswers.$inferSelect;

/**
 * Задача kb.answer для строки ответа: один вызов модели от имени спрашивающего и итог. who: клиент из данных задачи
 * (для пределов и журнала вызовов), у посетителя пусто. Любой сбой (нет ключа, предел, не JSON, обрезка, отказ, срок,
 * выбор не из показанного) ведёт к "ответа нет": строка не застревает в pending.
 */
export async function prepareAnswer(system: SystemActor, reader: AnswerReader | null, answerId: string, options: { cache?: boolean; except?: readonly string[] } = {}): Promise<AnswerStatus | null> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const [row] = await withActor(system, (tx) => tx.select().from(kbAnswers).where(and(eq(kbAnswers.answerId, answerId), eq(kbAnswers.status, 'pending'))).limit(1));
  if (!row) return null;
  let result: Final;
  let fromCache = false;
  try {
    // Страница уже показала "ответа нет" (HDK1 М5, решение 0513): модель не вызывается, бюджет не тратится.
    const expired = Date.now() - row.createdOn.getTime() > ANSWER_PENDING_SEC * 1000;
    // Тот же вопрос общей справки уже получил ответ, пока задача ждала очереди: сохранённый ответ без вызова модели (М5).
    // from_cache строки не меняется (триггер неизменности вопроса); признак такого ответа: нет ai_run_id.
    const cached = !expired && reader && options.cache === true && row.actorKind === 'public' && row.mode === 'answer' && kindOf(reader) === 'public'
      ? await cachedAnswer(reader, row.questionClean, row.locale, options.except ?? [])
      : null;
    if (expired) logEvent('info', 'kb.answer_expired', {});
    fromCache = cached !== null;
    result = expired
      ? { status: 'no_answer' }
      : cached
        ? { status: 'answered', leadId: cached.leadId, picks: cached.picks }
        : reader && kindOf(reader) === row.actorKind ? await decide(system, reader, row) : { status: 'no_answer' };
  } catch (error) {
    logEvent('warn', 'kb.answer_failed', { code: errorCodeOf(error) });
    result = { status: 'no_answer' };
  }
  const done = await withActor(system, async (tx) => {
    const updated = await tx
      .update(kbAnswers)
      .set({
        status: result.status,
        answeredOn: sql`now()`,
        ...(result.status === 'answered' ? { leadId: result.leadId, blockRefs: result.picks, articleIds: result.picks.map((p) => p.articleId) } : {}),
        ...(result.status === 'clarify' ? { articleIds: result.articleIds } : {}),
        ...(result.runId ? { aiRunId: result.runId } : {}),
      })
      .where(and(eq(kbAnswers.answerId, answerId), eq(kbAnswers.status, 'pending')))
      .returning({ answerId: kbAnswers.answerId });
    if (updated.length === 0) return false;
    // Сохранённый ответ посетителю: следующий такой же вопрос без вызова модели (решение 12 плана K4).
    if (result.status === 'answered' && row.actorKind === 'public' && options.cache === true && !fromCache) {
      const value = { leadId: result.leadId, blockRefs: result.picks, articleIds: result.picks.map((p) => p.articleId), expiresOn: sql`now() + make_interval(days => ${ANSWER_CACHE_DAYS})` };
      await tx
        .insert(kbAnswerCache)
        .values({ questionHash: answerCacheKey(row.questionClean, row.locale), locale: row.locale, ...value })
        .onConflictDoUpdate({ target: [kbAnswerCache.questionHash, kbAnswerCache.locale], set: value });
    }
    return true;
  });
  if (done && row.searchLogId) await markSearchAnswer({ logId: row.searchLogId, answered: result.status === 'answered' });
  return done ? result.status : null;
}

type Final =
  | { status: 'answered'; leadId: AnswerLeadId; picks: AnswerPick[]; runId?: string }
  | { status: 'clarify'; articleIds: string[]; runId?: string }
  | { status: 'no_answer' | 'limited'; runId?: string };

async function decide(system: SystemActor, reader: AnswerReader, row: AnswerRow): Promise<Final> {
  if (!(await answerEnabled()) || !(await orgAllowsAi(reader))) return { status: 'no_answer' };
  // Показанное перечитывается от имени спрашивающего: статья, снятая или изменённая после вопроса, модели не уходит.
  if (row.mode === 'clarify') return decideClarify(system, reader, row);
  const offered = limitOffered(await withActor(reader, (tx) => offeredPartsTx(tx, row.offered)));
  if (offered.length === 0) return { status: 'no_answer' };
  const outcome = await callAi(system, {
    purpose: reader.type === 'client' ? 'kb_answer' : 'kb_answer_public',
    orgId: reader.type === 'client' ? reader.orgId : null,
    refId: null,
    userId: reader.type === 'client' ? reader.userId : null,
    system: ANSWER_SYSTEM,
    data: buildAnswerData(row.questionClean, row.locale, offered),
    schema: answerPlan,
    maxTokens: MAX_TOKENS,
    structured: true,
    effort: 'low',
    timeoutMs,
  });
  if (outcome.status === 'limited') return { status: 'limited' };
  if (outcome.status !== 'ok') return { status: 'no_answer' };
  const picks = checkPlan(outcome.value, offered);
  if (!picks) return { status: 'no_answer', runId: outcome.runId };
  // Выбор ещё раз читается из копий от имени спрашивающего: блок, которого он не видит, ответом не станет.
  const blocks = await withActor(reader, (tx) => loadPublishedBlocksTx(tx, picks));
  if (blocks.length === 0) return { status: 'no_answer', runId: outcome.runId };
  return { status: 'answered', leadId: outcome.value.leadId, picks, runId: outcome.runId };
}

/**
 * Уточнение (решение 0510): кандидаты перечитываются от имени спрашивающего, модель только выбирает 2-3 статьи из них
 * или отказывается. Тот же предел расходов, журнал вызовов и срок, что у ответа.
 */
async function decideClarify(system: SystemActor, reader: AnswerReader, row: AnswerRow): Promise<Final> {
  const candidates = limitCandidates(await withActor(reader, (tx) => offeredPartsTx(tx, row.offered)));
  if (candidates.length < CLARIFY_MIN) return { status: 'no_answer' };
  const outcome = await callAi(system, {
    purpose: reader.type === 'client' ? 'kb_answer' : 'kb_answer_public',
    orgId: reader.type === 'client' ? reader.orgId : null,
    refId: null,
    userId: reader.type === 'client' ? reader.userId : null,
    system: CLARIFY_SYSTEM,
    data: buildClarifyData(row.questionClean, row.locale, candidates),
    schema: clarifyPlan,
    maxTokens: MAX_TOKENS,
    structured: true,
    effort: 'low',
    timeoutMs,
  });
  if (outcome.status === 'limited') return { status: 'limited' };
  if (outcome.status !== 'ok') return { status: 'no_answer' };
  const articleIds = checkClarify(outcome.value, candidates);
  return articleIds ? { status: 'clarify', articleIds, runId: outcome.runId } : { status: 'no_answer', runId: outcome.runId };
}

/** Срок ответа модели (HDK1 К5: подмена для тестов не использовалась и убрана). */
const timeoutMs = AI_FIRST_LINE_TIMEOUT_MS;

/**
 * Состояние ответа для читателя по идентификатору и токену опроса. Блоки и источники читаются от имени читателя:
 * статья снята, сужена или изменена после ответа, значит "ответа нет" и статьи. Ответ, не готовый дольше 150 секунд,
 * тоже "ответа нет". Чужой токен, другой вид спрашивающего и истёкший токен: not_found.
 */
export async function readAs(reader: AnswerReader, input: unknown): Promise<AnswerView> {
  const parsed = readInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const row = await withActor({ ...SYSTEM, wide: 'self' }, (tx) =>
    answerByTokenTx(tx, { answerId: parsed.data.answerId, tokenHash: tokenHash(parsed.data.pollToken), actorKind: kindOf(reader), windowHours: ANSWER_POLL_HOURS }),
  );
  if (!row) throw new HdkError('not_found');
  const articles = () => withActor(reader, (tx) => articleHitsTx(tx, row.offered));
  if (row.status === 'pending') return Date.now() - row.createdOn.getTime() > ANSWER_PENDING_SEC * 1000 ? { status: 'no_answer', articles: await articles() } : { status: 'pending' };
  if (row.status === 'answered' && row.blockRefs && row.leadId) {
    const picks = row.blockRefs;
    const leadId = row.leadId;
    const view = await withActor(reader, async (tx) => {
      const blocks = await loadPublishedBlocksTx(tx, picks);
      return blocks.length > 0 ? { blocks, sources: await articleHitsTx(tx, picks) } : null;
    });
    if (view) return { status: 'answered', leadId, ...view };
    return { status: 'no_answer', articles: await articles() };
  }
  // Уточнение: варианты читаются от имени читателя; снятая или суженная статья пропадает, меньше двух - "ответа нет".
  if (row.status === 'clarify') {
    const shown = await articles();
    const options = row.articleIds.map((id) => shown.find((hit) => hit.articleId === id)).filter((hit): hit is KbArticleHit => hit !== undefined);
    return options.length >= CLARIFY_MIN ? { status: 'clarify', options, articles: shown } : { status: 'no_answer', articles: shown };
  }
  return { status: row.status === 'limited' ? 'limited' : 'no_answer', articles: await articles() };
}

/** Состояние ответа клиенту (GET /api/kb/answer, zone=portal или widget). */
export async function readAnswer(actor: ClientActor, input: unknown): Promise<AnswerView> {
  if (actor?.type !== 'client') throw new HdkError('forbidden');
  return readAs(actor, input);
}

/**
 * Оценка готового ответа по токену опроса: одна на ответ, в течение суток после вопроса. Отметка уходит и в строку
 * журнала поиска. Неверный ввод, чужой токен и повтор: тихо, без ошибки.
 */
export async function rateAnswer(input: unknown): Promise<void> {
  const parsed = rateInput.safeParse(input);
  if (!parsed.success) return;
  const { answerId, pollToken, helpful } = parsed.data;
  const [rated] = await withActor({ ...SYSTEM, wide: 'self' }, (tx) =>
    tx
      .update(kbAnswers)
      .set({ rating: helpful })
      .where(
        and(
          eq(kbAnswers.answerId, answerId),
          eq(kbAnswers.pollTokenHash, tokenHash(pollToken)),
          eq(kbAnswers.status, 'answered'),
          isNull(kbAnswers.rating),
          sql`${kbAnswers.createdOn} > now() - make_interval(hours => ${ANSWER_POLL_HOURS})`,
        ),
      )
      .returning({ searchLogId: kbAnswers.searchLogId }),
  );
  if (rated?.searchLogId) await rateSearchAnswer({ logId: rated.searchLogId, helpful });
}

/**
 * Части для ответа по найденным частям статей (стык с потоком А): текст блоков из копий, видимых спрашивающему.
 * Найденное без уверенности сюда не передаётся: ответ готовится только по уверенному совпадению (решение 13).
 */
export async function offeredParts(reader: AnswerReader, hits: readonly { articleId: string; locale: Locale; part: number; blockIds: string[] }[]): Promise<OfferedPart[]> {
  if (hits.length === 0) return [];
  return withActor(reader, (tx) => offeredPartsTx(tx, hits));
}

/** Ночная очистка: ответы старше 13 месяцев и истёкшие сохранённые ответы. Только система. */
export async function cleanupAnswers(system: SystemActor, now: Date = new Date()): Promise<{ answers: number; cache: number }> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - ANSWER_KEEP_MONTHS);
  return withActor(system, (tx) => cleanupAnswersTx(tx, cutoff));
}
