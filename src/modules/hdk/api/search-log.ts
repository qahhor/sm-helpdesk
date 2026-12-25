import 'server-only';
import { and, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { LOCALES } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { consumeRateLimit, deleteInBatches, ipRateKey, problemResponse, readLimited } from '@/modules/hdc/api';
import { errorCodeOf, HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, KB_AUDIENCES, type KbAudience, SEARCH_LOG_ACTORS, SEARCH_LOG_ZONES, type SearchLogActor, type SearchLogZone } from '../pref';
import { kbPublished, kbSearchLog } from '../schema';
import { maskQuery } from './misses';

// Модуль hdk, слой api: журнал поиска по справке (веха K4, задача 4; ТЗ KB-49, 18.8 строка 4399; решения 7 и 8
// плана K4; решение 0235). Строку пишет система после поиска посетителя, клиента или сотрудника: текст после маски данных, язык,
// вид спрашивающего, зона и число результатов. Пользователя, организации, адреса и сессии функции не принимают вовсе:
// записать их в журнал нечем. Поиск сотрудника (план HDK3, Б2) пишется с видом staff и зоной agent, тоже без имени:
// его вопросы без ответа попадают в пробелы. Журнал вспомогательный: сбой записи
// или отметки не ломает поиск, функции отвечают пусто. Журналом аудита не дублируется (общие ограничения плана).
// Кеша нет.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.search_log', wide: 'portal' };
/** Срок хранения строк журнала, как у исходов подсказки (решение 7 плана K4). */
export const SEARCH_LOG_KEEP_MONTHS = 13;
/** Выбранная статья отмечается в течение суток после поиска: позже это уже не переход из выдачи. */
export const SEARCH_CLICK_WINDOW_HOURS = 24;
/** Число результатов в строке не больше этого (ограничение hdk_search_log_c5). */
export const SEARCH_LOG_RESULTS_MAX = 1000;
/** Отметок выбранной статьи с одного адреса: 60 в минуту, как подсказок при вводе (решение 14 плана K4). */
export const SEARCH_CLICK_PER_IP = { limit: 60, windowSec: 60 };
const CLICK_BODY_LIMIT = 1024;
const MIN_CHARS = 3;
/**
 * Что из опубликованного видит вид спрашивающего: посетитель только публичное, клиент публичное и клиентское,
 * сотрудник любую аудиторию (базу по уровню журнал не проверяет: отметку читает только сотрудник, текста в ней нет).
 */
const SEEN_BY: Record<SearchLogActor, KbAudience[]> = { public: ['public'], client: ['public', 'clients'], staff: [...KB_AUDIENCES] };

const logInput = z.strictObject({
  text: z.string().max(2000),
  locale: z.enum(LOCALES),
  actorKind: z.enum(SEARCH_LOG_ACTORS),
  zone: z.enum(SEARCH_LOG_ZONES),
  resultsCount: z.number().int(),
  aiAnswered: z.literal(false).optional(),
});
const clickInput = z.strictObject({ logId: z.uuid(), number: z.int().positive().max(ARTICLE_NUMBER_MAX) });
const answerInput = z.strictObject({ logId: z.uuid(), answered: z.boolean() });
const ratingInput = z.strictObject({ logId: z.uuid(), helpful: z.boolean() });

/** Слова запроса из двух и более букв или цифр; маска `***` словом не считается. */
const words = (text: string): number => text.match(/[\p{L}\p{N}]{2,}/gu)?.length ?? 0;

/**
 * Записать запрос поиска. Отвечает идентификатором строки (его получает браузер вместе с выдачей, чтобы отметить
 * выбранную статью) или null: запрос из одного слова, короче трёх знаков, из одних замаскированных данных, либо
 * запись не удалась. Вызывает маршрут поиска после выдачи; текст передаётся как набран, маску ставит эта функция.
 * aiAnswered false: ответа AI не будет (решение 0470), строка сразу "без ответа", как после отказа вопроса.
 */
export async function logSearch(input: { text: string; locale: Locale; actorKind: SearchLogActor; zone: SearchLogZone; resultsCount: number; aiAnswered?: false }): Promise<string | null> {
  const parsed = logInput.safeParse(input);
  if (!parsed.success) return null;
  const data = parsed.data;
  const queryClean = maskQuery(data.text);
  if ([...queryClean].length < MIN_CHARS || words(queryClean) < 2) return null;
  const resultsCount = Math.min(Math.max(data.resultsCount, 0), SEARCH_LOG_RESULTS_MAX);
  try {
    const [row] = await withActor(SYSTEM, (tx) =>
      tx
        .insert(kbSearchLog)
        .values({ queryClean, locale: data.locale, actorKind: data.actorKind, zone: data.zone, resultsCount, ...(data.aiAnswered === false ? { aiAnswered: false } : {}) })
        .returning({ logId: kbSearchLog.logId }),
    );
    return row?.logId ?? null;
  } catch (error) {
    // Журнал вспомогательный: сбой записи не должен мешать поиску, но виден в журнале процесса (план HDK2, К18).
    logEvent('warn', 'kb.search_log_failed', { step: 'log', code: errorCodeOf(error) });
    return null;
  }
}

/**
 * Отметить статью, открытую из выдачи (POST /api/kb/search/click). Отмечается один раз, в течение суток после поиска
 * и только статья, опубликованная для вида спрашивающего из строки журнала: посетителю публичная, клиенту публичная
 * или клиентская. Неверный ввод, неизвестная строка и невидимая статья: тихо, без ошибки, чтобы по ответу нельзя
 * было узнать, есть ли строка или статья.
 */
export async function logSearchClick(input: unknown): Promise<void> {
  const parsed = clickInput.safeParse(input);
  if (!parsed.success) return;
  const { logId, number } = parsed.data;
  try {
    await withActor(SYSTEM, async (tx) => {
      const since = sql`now() - make_interval(hours => ${SEARCH_CLICK_WINDOW_HOURS})`;
      const [log] = await tx
        .select({ actorKind: kbSearchLog.actorKind })
        .from(kbSearchLog)
        .where(and(eq(kbSearchLog.logId, logId), isNull(kbSearchLog.clickedOn), gt(kbSearchLog.createdOn, since)))
        .limit(1)
        .for('update');
      if (!log) return;
      const [copy] = await tx
        .select({ articleId: kbPublished.articleId })
        .from(kbPublished)
        .where(and(eq(kbPublished.articleNumber, number), inArray(kbPublished.audience, SEEN_BY[log.actorKind])))
        .limit(1);
      if (!copy) return;
      await tx.update(kbSearchLog).set({ clickedArticleId: copy.articleId, clickedOn: sql`now()` }).where(and(eq(kbSearchLog.logId, logId), isNull(kbSearchLog.clickedOn)));
    });
  } catch (error) {
    // Отметка вспомогательная: сбой не должен мешать открытию статьи.
    logEvent('warn', 'kb.search_log_failed', { step: 'click', code: errorCodeOf(error) });
  }
}

/**
 * Обработчик POST /api/kb/search/click. Сессию не читает: в строке журнала нет пользователя, отметке он не нужен.
 * Тело JSON до 1 КБ, схема Zod, предел частоты с адреса. Ответ 204 одинаков для известной и неизвестной строки.
 */
export async function handleSearchClick(request: Request): Promise<Response> {
  if (request.method !== 'POST') return problemResponse(405, 'method_not_allowed', { Allow: 'POST' });
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (type !== 'application/json') return problemResponse(415, 'unsupported_media_type');
  const limit = await consumeRateLimit(ipRateKey('kb-search-click:ip', request.headers), SEARCH_CLICK_PER_IP);
  if (!limit.allowed) return problemResponse(429, 'rate_limited', { 'Retry-After': String(limit.retryAfterSec) });
  const text = await readLimited(request, CLICK_BODY_LIMIT);
  if (text === null) return problemResponse(413, 'too_large');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return problemResponse(400, 'invalid_json');
  }
  if (!clickInput.safeParse(body).success) return problemResponse(400, 'invalid_input');
  await logSearchClick(body);
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } });
}

/**
 * Отметить, дал ли AI ответ на запрос строки журнала (вызывает код ответа по справке, поток В). Ставится один раз.
 */
export async function markSearchAnswer(input: { logId: string; answered: boolean }): Promise<void> {
  const parsed = answerInput.safeParse(input);
  if (!parsed.success) return;
  const { logId, answered } = parsed.data;
  try {
    await withActor(SYSTEM, (tx) => tx.update(kbSearchLog).set({ aiAnswered: answered }).where(and(eq(kbSearchLog.logId, logId), isNull(kbSearchLog.aiAnswered))));
  } catch (error) {
    // Отметка вспомогательная.
    logEvent('warn', 'kb.search_log_failed', { step: 'answered', code: errorCodeOf(error) });
  }
}

/** Оценка ответа AI в строке журнала: одна на строку и только у данного ответа. */
export async function rateSearchAnswer(input: { logId: string; helpful: boolean }): Promise<void> {
  const parsed = ratingInput.safeParse(input);
  if (!parsed.success) return;
  const { logId, helpful } = parsed.data;
  try {
    await withActor(SYSTEM, (tx) =>
      tx.update(kbSearchLog).set({ aiRating: helpful }).where(and(eq(kbSearchLog.logId, logId), eq(kbSearchLog.aiAnswered, true), isNull(kbSearchLog.aiRating))),
    );
  } catch (error) {
    // Оценка вспомогательная.
    logEvent('warn', 'kb.search_log_failed', { step: 'rating', code: errorCodeOf(error) });
  }
}

/** Ночная очистка: строки журнала старше 13 месяцев удаляются пачками (план HDK2, М30). Только система. */
export async function cleanupSearchLog(system: SystemActor, now: Date = new Date()): Promise<number> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - SEARCH_LOG_KEEP_MONTHS);
  return deleteInBatches(system, { table: kbSearchLog, id: kbSearchLog.logId, where: lt(kbSearchLog.createdOn, cutoff) });
}
