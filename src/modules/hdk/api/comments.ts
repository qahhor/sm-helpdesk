import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { consumeRateLimit, rateKey, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { RATE_RULES } from './rate-rules';
import { anonymizedAccountName } from '@/modules/hdu/api/accounts';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { addCommentTx, clearCommentAuthorNameTx, moderateCommentTx, notifyPendingCommentTx, type PendingComment, pendingCommentsTx, type ShownComment, shownCommentsTx } from '../core/comments';
import { cursorOrThrow, pageOf } from '../core/list-page';
import { HdkError, parseOrThrow, pgCodeOf } from '../error';
import { ARTICLE_NUMBER_MAX, COMMENT_BODY_MAX, COMMENT_MODERATION_LEVEL, COMMENT_REJECT_REASON_MAX, COMMENTS_PAGE_LIMIT } from '../pref';

// Модуль hdk, слой api: комментарии клиентов к статьям и их модерация (веха K3, задача В2; KB-04, KB-60, K-T9, K-I12;
// решение 10 плана K3, решение 0232). Пишет только вошедший клиент и только в кабинете: функции открытой зоны
// (api/public.ts) комментариев не читают и не пишут. Комментарий виден другим клиентам после решения модератора
// (уровень 3 в пространстве статьи), без организации автора. Текст это простой текст: ссылки в нём размечает
// commentParts (src/ui/reader/comment-text.ts). В модель комментарии не уходят.

export type { PendingComment, ShownComment } from '../core/comments';
export { COMMENT_BODY_MAX, COMMENT_REJECT_REASON_MAX } from '../pref';

const SYSTEM: SystemActor = { type: 'system', job: 'kb.comments' };
const ANONYMIZE: SystemActor = { type: 'system', job: 'identity.anonymize' };

const number = z.int().positive().max(ARTICLE_NUMBER_MAX);
/** Управляющие знаки, кроме перевода строки и табуляции, в тексте не принимаются (NUL база не хранит). */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const text = (max: number) =>
  z
    .string()
    .max(max * 4)
    .refine((value) => !CONTROL.test(value))
    .transform((value) => value.replace(/\r\n?/g, '\n').trim())
    .refine((value) => value.length >= 1 && value.length <= max);

const addInput = z.strictObject({ number, locale: z.enum(LOCALES), body: text(COMMENT_BODY_MAX) });

/**
 * Комментарий клиента к статье, которую он видит: состояние "ждёт модерации". Автор, организация и имя из сессии, а не
 * из запроса. Предел: 5 комментариев в час на пользователя. Сотрудники с уровнем 3 в пространстве статьи получают
 * уведомление (одно, пока у статьи есть ждущий комментарий).
 */
export async function addComment(ctx: Pick<ClientContext, 'actor' | 'user'>, input: unknown): Promise<{ commentId: string }> {
  if (ctx?.actor?.type !== 'client') throw new HdkError('forbidden');
  const data = parseOrThrow(addInput, input);
  const limit = await consumeRateLimit(rateKey('kb-comment:user', ctx.actor.userId), RATE_RULES.kbCommentPerUser);
  if (!limit.allowed) throw new HdkError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const added = await withActor(ctx.actor, (tx) => addCommentTx(tx, { articleNumber: data.number, locale: data.locale, body: data.body, authorName: ctx.user.name }));
  // Клиент не знает, кто модерирует, и уведомлений сотрудникам не пишет: это делает система.
  await withActor({ ...SYSTEM, wide: 'portal' }, (tx) => notifyPendingCommentTx(tx, added.commentId));
  return added;
}

const listInput = z.strictObject({ number, locale: z.enum(LOCALES) });

/** Комментарии статьи для клиента: опубликованные (без организации автора) и свои в любом состоянии. */
export async function articleComments(ctx: Pick<ClientContext, 'actor'>, input: unknown): Promise<ShownComment[]> {
  if (ctx?.actor?.type !== 'client') throw new HdkError('forbidden');
  const data = parseOrThrow(listInput, input);
  return withActor(ctx.actor, (tx) => shownCommentsTx(tx, data.number, data.locale));
}

const pendingInput = z.strictObject({ q: z.string().trim().max(100).optional(), after: z.string().max(100).optional() });

/** Очередь модерации сотрудника, первая страница: ждущие комментарии пространств, где его уровень не ниже 3. */
export async function listPendingComments(ctx: StaffContext, query?: string): Promise<PendingComment[]> {
  return (await pendingCommentsPage(ctx, query === undefined ? {} : { q: query })).rows;
}

/** Страница очереди модерации после курсора after (план HDK3, Ж3); next: курсор следующей или null. */
export async function pendingCommentsPage(ctx: StaffContext, input: unknown = {}): Promise<{ rows: PendingComment[]; next: string | null }> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const data = parseOrThrow(pendingInput, input);
  const after = cursorOrThrow(data.after, 'uuid');
  return withActor(ctx.actor, async (tx) => {
    const spaces = await tx.execute<{ ids: string[] | null }>(sql`select app.kb_spaces(${COMMENT_MODERATION_LEVEL})::text[] as ids`);
    const found = await pendingCommentsTx(tx, spaces.rows[0]?.ids ?? [], data.q, { ...(after ? { after } : {}), limit: COMMENTS_PAGE_LIMIT + 1 });
    return pageOf(found, COMMENTS_PAGE_LIMIT, (row) => row.commentId);
  });
}

const moderateInput = z.strictObject({ commentId: z.uuid(), decision: z.enum(['published', 'rejected']), reason: text(COMMENT_REJECT_REASON_MAX).optional() });

/**
 * Решение модератора: опубликовать или отклонить (с причиной для автора, по желанию). Уровень 3 в пространстве статьи
 * проверяет база: комментарий, которого сотрудник не видит или не модерирует, отвечает "не найдено". Журнал той же
 * транзакцией.
 */
export async function moderateComment(ctx: StaffContext, input: unknown): Promise<void> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const data = parseOrThrow(moderateInput, input);
  if (data.decision === 'published' && data.reason !== undefined) throw new HdkError('invalid_input');
  try {
    await withActor(ctx.actor, (tx) => moderateCommentTx(tx, data.commentId, data.decision, data.reason));
  } catch (error) {
    if (pgCodeOf(error) === '42501') throw new HdkError('forbidden');
    throw error;
  }
}

const anonymizeInput = z.strictObject({ userId: z.uuid() });

/**
 * Имя автора в комментариях обезличенной учётной записи (ТЗ 14.6; как имя автора идей, решение 0162): комментарий
 * остаётся, имя снимается. Вызывает администратор портала после обезличивания; запись делает система. У действующей
 * учётной записи ничего не меняется. Журнал user.comments_anonymized той же транзакцией, без текста.
 */
export async function anonymizeCommentAuthor(ctx: StaffContext, input: unknown): Promise<{ comments: number }> {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdkError('forbidden');
  const { userId } = parseOrThrow(anonymizeInput, input);
  if ((await anonymizedAccountName(userId)) === null) return { comments: 0 };
  return withActor({ ...ANONYMIZE, wide: 'self' }, async (tx) => {
    const comments = await clearCommentAuthorNameTx(tx, userId);
    if (comments > 0) await writeAudit(tx, { action: 'user.comments_anonymized', objectType: 'user', objectId: userId, diff: { comments } });
    return { comments };
  });
}
