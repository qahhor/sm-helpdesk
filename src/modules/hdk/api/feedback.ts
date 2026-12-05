import 'server-only';
import { createHmac } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { env } from '@/env';
import { LOCALES, type Locale } from '@/i18n/locales';
import { clientIp, consumeRateLimit, ipBucket, ipRateKey, problemResponse, rateKey, readLimited } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { addFeedbackTx, applyFeedbackTx } from '../core/feedback';
import { HdkError, isHdkError } from '../error';
import { ARTICLE_NUMBER_MAX, FEEDBACK_APPLY_BATCH, FEEDBACK_COMMENT_MAX, FEEDBACK_REASONS, type FeedbackReason, READER_TYPES } from '../pref';
import { kbDeflectionEvents, kbPublished } from '../schema';
import { rateAnswer } from './answer';
import { publicFeedback } from './public';

// Модуль hdk, слой api: оценки статей (веха K3, задача В1; KB-03, KB-62; решения 8 и 9 плана K3, решение 0232).
// Клиент оценивает из кабинета под своим актором, посетитель через POST /api/kb/feedback от актора public (его строит
// только api/public.ts). Счётчики статьи и порог "требует проверки" пишет система: сразу после оценки клиента (как
// на этапе 1) и задачей kb.feedback_apply для оценок посетителей.

export { FEEDBACK_COMMENT_MAX, FEEDBACK_REASONS, type FeedbackReason } from '../pref';

const SYSTEM: SystemActor = { type: 'system', job: 'kb.feedback' };

/** Порядок языков, если язык копии не назван (кнопки этапа 1): узбекский, русский, английский. */
const FALLBACK: readonly Locale[] = ['uz', 'ru', 'en'];

export type ClientFeedback = { number: number; locale?: Locale; helpful: boolean; reason?: FeedbackReason; comment?: string; sessionId?: string };

/**
 * Оценка клиента: строка под его актором, затем система учитывает её в счётчиках статьи и обновляет исход сессии
 * подсказки (решение 12 плана M5: только своя сессия, решение было в показанных, обращение ещё не создано).
 */
export async function recordFeedbackOf(actor: ClientActor, data: ClientFeedback): Promise<{ counted: boolean }> {
  const perUser = await consumeRateLimit(rateKey('kb-feedback:user', actor.userId), RATE_RULES.kbFeedbackPerUser);
  if (!perUser.allowed) throw new HdkError('rate_limited', { retryAfterSec: perUser.retryAfterSec });
  const { articleId, counted } = await withActor(actor, async (tx) => {
    // Статья видна клиенту: иначе голосовать не за что (внутренняя, черновик и архивная неразличимы).
    const copies = await tx
      .select({ articleId: kbPublished.articleId, locale: kbPublished.locale })
      .from(kbPublished)
      .where(and(eq(kbPublished.articleNumber, data.number), inArray(kbPublished.type, [...READER_TYPES])));
    const order = data.locale ? [data.locale] : FALLBACK;
    const copy = order.map((locale) => copies.find((row) => row.locale === locale)).find((row) => row !== undefined);
    if (!copy) throw new HdkError('not_found');
    const added = await addFeedbackTx(tx, {
      articleNumber: data.number,
      locale: copy.locale,
      helpful: data.helpful,
      ...(data.reason ? { reason: data.reason } : {}),
      ...(data.comment !== undefined ? { comment: data.comment } : {}),
    });
    return { articleId: copy.articleId, counted: added.counted };
  });
  await withActor(SYSTEM, async (tx) => {
    if (counted) await applyFeedbackTx(tx, new Date(), { articleId });
    if (data.sessionId)
      await tx
        .update(kbDeflectionEvents)
        // Статья "Помогло" по сессии (веха K8, KB-53; решение 4 плана K8-2): считается только при исходе helped; в сессии
        // засчитывается первая статья с "Помогло", вторая её не вытесняет (решение 0259, уточнение 7).
        .set({ outcome: data.helpful ? 'helped' : 'not_helped', ...(data.helpful ? { helpedArticleId: sql`coalesce(${kbDeflectionEvents.helpedArticleId}, ${articleId}::uuid)` } : {}) })
        .where(
          and(
            eq(kbDeflectionEvents.sessionId, data.sessionId),
            eq(kbDeflectionEvents.userId, actor.userId),
            eq(kbDeflectionEvents.orgId, actor.orgId),
            sql`${articleId}::uuid = any(${kbDeflectionEvents.shownArticleIds})`,
            sql`${kbDeflectionEvents.outcome} <> 'ticket_created'`,
          ),
        );
  });
  return { counted };
}

const clientInput = z.strictObject({
  number: z.int().positive().max(ARTICLE_NUMBER_MAX),
  locale: z.enum(LOCALES),
  helpful: z.boolean(),
  reason: z.enum(FEEDBACK_REASONS).optional(),
  comment: z.string().trim().min(1).max(FEEDBACK_COMMENT_MAX).optional(),
  sessionId: z.uuid().optional(),
});

/**
 * Оценка статьи клиентом в кабинете: "Да" или "Нет" с причиной и свободным текстом до 500 знаков. Причина обязательна
 * при плохой оценке и не принимается при хорошей. Один голос на версию статьи: повтор отвечает counted = false.
 */
export async function recordClientFeedback(ctx: Pick<ClientContext, 'actor'>, input: unknown): Promise<{ counted: boolean }> {
  const parsed = clientInput.safeParse(input);
  if (!parsed.success || parsed.data.helpful !== (parsed.data.reason === undefined)) throw new HdkError('invalid_input');
  const { number, locale, helpful, reason, comment, sessionId } = parsed.data;
  return recordFeedbackOf(ctx.actor, { number, locale, helpful, ...(reason ? { reason } : {}), ...(comment ? { comment } : {}), ...(sessionId ? { sessionId } : {}) });
}

/**
 * Отпечаток посетителя для оценки (решение 9 плана K3): HMAC адреса и строки браузера с суточной солью, ключ выведен
 * из ENCRYPTION_KEY. Адрес не хранится; на следующий день отпечаток другой, связать оценки разных дней нельзя.
 */
export function visitorHash(request: Request, now: Date = new Date()): string {
  const ip = clientIp(request.headers) ?? 'unknown';
  return createHmac('sha256', daySalt(now)).update(`${ip}\n${request.headers.get('user-agent') ?? ''}`).digest('hex');
}

/** Суточная соль отпечатков посетителя: ключ выведен из ENCRYPTION_KEY, на следующий день соль другая. */
function daySalt(now: Date): Buffer {
  const key = createHmac('sha256', Buffer.from(env.ENCRYPTION_KEY, 'base64')).update('hdk:feedback-visitor').digest();
  return createHmac('sha256', key).update(now.toISOString().slice(0, 10)).digest();
}

/**
 * Отпечаток читателя для порога "требует проверки" (проход исправлений K3 и K4, находка B-I2; решение 0239): HMAC только
 * адреса (IPv4 целиком, IPv6 по сети /64, как счётчики частоты) с той же суточной солью. Строку браузера посетитель
 * задаёт сам, поэтому в порог она не входит: три строки браузера с одного адреса это один читатель.
 */
export function readerHash(request: Request, now: Date = new Date()): string {
  return createHmac('sha256', daySalt(now)).update(`reader\n${ipBucket(clientIp(request.headers))}`).digest('hex');
}

const BODY_LIMIT = 2048;

/** Тело оценки ответа AI: { kind: 'answer', answerId, pollToken, helpful }. Токен проверяет rateAnswer. */
const answerRatingInput = z.strictObject({ kind: z.literal('answer'), answerId: z.uuid(), pollToken: z.string().max(100), helpful: z.boolean() });
/** Ветка answer выбирается полем kind; у оценки статьи этого поля нет, любое другое значение отклоняет её схема. */
const isAnswerRating = (body: unknown): boolean => typeof body === 'object' && body !== null && 'kind' in body;

/**
 * POST /api/kb/feedback: оценка статьи посетителем без входа. Сессию и куки не читает: строка всегда от актора public.
 * Не POST 405, не JSON 415 и 400, тело больше 2 КБ 413, частота с адреса 429, неверные данные 400, статья посетителю
 * не видна 404, иначе 200 и { counted }. Тело с полем kind это оценка ответа AI (ветка answer, веха K4): 200 и
 * { ok: true } при верной схеме, предел частоты общий.
 */
export async function handlePublicFeedback(request: Request): Promise<Response> {
  if (request.method !== 'POST') return problemResponse(405, 'method_not_allowed', { Allow: 'POST' });
  // Чужая страница не пришлёт application/json без предварительного запроса CORS.
  if ((request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() !== 'application/json') return problemResponse(415, 'unsupported_media_type');
  const limit = await consumeRateLimit(ipRateKey('kb-feedback:ip', request.headers), RATE_RULES.kbFeedbackPerIp);
  if (!limit.allowed) return problemResponse(429, 'rate_limited', { 'Retry-After': String(limit.retryAfterSec) });
  const text = await readLimited(request, BODY_LIMIT);
  if (text === null) return problemResponse(413, 'too_large');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return problemResponse(400, 'invalid_json');
  }
  if (isAnswerRating(body)) {
    // Ветка answer (веха K4, поток Д; решения 0236, п. 15, и 0238): оценка ответа AI по токену опроса, без сессии.
    // Чужой или устаревший токен и повтор ничего не меняют, а ответ тот же: по нему не узнать, был ли такой ответ.
    const parsed = answerRatingInput.safeParse(body);
    if (!parsed.success) return problemResponse(400, 'invalid_input');
    const { answerId, pollToken, helpful } = parsed.data;
    await rateAnswer({ answerId, pollToken, helpful });
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  try {
    const { counted } = await publicFeedback(body, { hash: visitorHash(request), reader: readerHash(request) });
    return Response.json({ counted }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return error.code === 'not_found' ? problemResponse(404, 'not_found') : problemResponse(400, 'invalid_input');
  }
}

/**
 * Задача kb.feedback_apply (раз в минуту, от system): неучтённые оценки порциями, каждая в своей транзакции. Сбой
 * посреди оставляет учтёнными готовые порции, следующий запуск продолжает с остальных.
 */
export async function feedbackApply(actor: SystemActor, now: Date = new Date(), opts: { batch?: number } = {}): Promise<{ applied: number; marked: number }> {
  const limit = Math.max(1, opts.batch ?? FEEDBACK_APPLY_BATCH);
  const total = { applied: 0, marked: 0 };
  for (;;) {
    const done = await withActor(actor, (tx) => applyFeedbackTx(tx, now, { limit }));
    total.applied += done.applied;
    total.marked += done.marked;
    if (done.applied < limit) return total;
  }
}
