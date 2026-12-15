import 'server-only';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { listStaffDirectory, type StaffMember } from '@/modules/hdu/api/staff-lookup';
import {
  addCommentTx,
  allowedReviewersTx,
  decideTx,
  rejectTx,
  replyTx,
  resolveTx,
  reviewScopeTx,
  type ReviewView,
  reviewViewTx,
  submitTx,
  withdrawTx,
  workingVersionIdTx,
} from '../core/approval';
import { articleByNumberTx, type ArticleRow } from '../core/editor';
import type { Review } from '../core/publish';
import { followUpCandidatesTx } from '../core/publish-modes';
import { levelTx } from '../core/spaces';
import { BLOCK_ID } from '../doc-rules';
import { HdkError } from '../error';
import { APPROVAL_STEPS_MAX, ARTICLE_NUMBER_MAX, KB_LEVELS, REVIEW_COMMENT_MAX, REVISION_MAX, type VersionState } from '../pref';
import { readAllowedDomains } from './publish';

// Модуль hdk, слой api: согласование версии (веха K2, задача 2; ТЗ 18.7, KB-20, KB-43, UX-W-14; решения 4-8 плана K2).
// Точки входа только для сотрудника. Уровень в пространстве статьи проверяет и код (ответ "нет прав"), и база
// (политики и триггеры миграций 0160, 0161): отправить и ответить автор (2), замечание и решение рецензент (3), сбросить
// утверждение автор версии или публикующий (4), отклонить черновик автор, иное управляющий (5). Журнал аудита и
// уведомления той же транзакцией.

export type { ReviewView } from '../core/approval';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

/** Отказ базы (триггер или политика) это "нет прав", гонка за единственную рабочую версию языка и чужая блокировка черновика это конфликт. */
async function run<T>(ctx: StaffContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  try {
    return await withActor(ctx.actor, fn);
  } catch (error) {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    if (pgCode(error) === '23505') throw new HdkError('conflict');
    // Черновик держит живой блокировкой другой сотрудник (находка B7, решение 0216): отправить или отклонить его нельзя.
    if (pgCode(error) === '55P03') throw new HdkError('conflict');
    throw error;
  }
}

/** Статья по номеру и уровень актора в её пространстве не ниже need. Невидимая статья не существует. */
async function articleAt(tx: Tx, number: number, need: number): Promise<{ article: ArticleRow; level: number }> {
  const article = await articleByNumberTx(tx, number);
  if (!article) throw new HdkError('not_found');
  const level = await levelTx(tx, article.spaceId);
  if (level < need) throw new HdkError('forbidden');
  return { article, level };
}

const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const locale = z.enum(LOCALES);
const versionRef = { number, locale, versionId: z.uuid() };
const body = z.string().trim().min(1).max(REVIEW_COMMENT_MAX);

const submitInput = z.strictObject({ ...versionRef, revision: z.string().min(1).max(REVISION_MAX), reviewerId: z.uuid() });

/** Отправка на проверку выбранному рецензенту (ТЗ 18.7). Панель готовности не пройдена: not_ready с причинами. */
export async function submitForReview(
  ctx: StaffContext,
  input: unknown,
): Promise<{ status: 'in_review'; round: number } | ({ status: 'not_ready' } & Review) | { status: 'conflict' }> {
  const data = parse(submitInput, input);
  const allowedDomains = await readAllowedDomains();
  const outcome = await run(ctx, async (tx) => {
    const { article } = await articleAt(tx, data.number, 2);
    return submitTx(tx, article, { locale: data.locale, versionId: data.versionId, revision: data.revision, reviewerId: data.reviewerId, userId: ctx.actor.userId, allowedDomains });
  });
  if (outcome.status === 'not_found') throw new HdkError('not_found');
  if (outcome.status === 'reviewer_not_allowed') throw new HdkError('invalid_input');
  return outcome;
}

const decideInput = z.strictObject({
  reviewId: z.uuid(),
  decision: z.enum(['approve', 'return']),
  nextReviewerId: z.uuid().optional(),
  customerDataChecked: z.boolean().optional(),
});

/** Решение назначенного рецензента: утвердить шаг (не последнему шагу нужен следующий рецензент) или вернуть автору. */
export async function decideReview(ctx: StaffContext, input: unknown): Promise<{ state: VersionState }> {
  const data = parse(decideInput, input);
  const outcome = await run(ctx, async (tx) => {
    const scope = await reviewScopeTx(tx, data.reviewId);
    if (!scope) throw new HdkError('not_found');
    if ((await levelTx(tx, scope.spaceId)) < KB_LEVELS.reviewer) throw new HdkError('forbidden');
    return decideTx(tx, { ...data, userId: ctx.actor.userId });
  });
  if (outcome.status === 'not_found') throw new HdkError('not_found');
  if (outcome.status === 'not_reviewer') throw new HdkError('forbidden');
  if (outcome.status === 'not_pending') throw new HdkError('conflict');
  if (outcome.status === 'invalid') throw new HdkError('invalid_input', { reason: outcome.reason });
  return { state: outcome.state };
}

const commentInput = z.strictObject({ number, versionId: z.uuid(), blockId: z.string().regex(BLOCK_ID), body });

/** Замечание рецензента к абзацу версии на проверке (UX-W-14). */
export async function addReviewComment(ctx: StaffContext, input: unknown): Promise<{ commentId: string }> {
  const data = parse(commentInput, input);
  const outcome = await run(ctx, async (tx) => {
    const { article } = await articleAt(tx, data.number, 3);
    return addCommentTx(tx, article, data);
  });
  if (outcome.status === 'not_found') throw new HdkError('not_found');
  if (outcome.status === 'not_in_review') throw new HdkError('conflict');
  if (outcome.status === 'no_block') throw new HdkError('invalid_input');
  return { commentId: outcome.commentId };
}

/** Ответ на замечание: автор и рецензент. */
export async function replyReviewComment(ctx: StaffContext, input: unknown): Promise<{ commentId: string }> {
  const data = parse(z.strictObject({ number, commentId: z.uuid(), body }), input);
  const reply = await run(ctx, async (tx) => {
    const { article } = await articleAt(tx, data.number, 2);
    return replyTx(tx, article, data);
  });
  if (!reply) throw new HdkError('not_found');
  return reply;
}

/** Закрыть замечание: его автор или автор версии, по одному (UX-W-14). */
export async function resolveReviewComment(ctx: StaffContext, input: unknown): Promise<void> {
  const data = parse(z.strictObject({ number, commentId: z.uuid() }), input);
  const outcome = await run(ctx, async (tx) => {
    const { article } = await articleAt(tx, data.number, 2);
    return resolveTx(tx, article, { commentId: data.commentId, userId: ctx.actor.userId });
  });
  if (outcome === 'not_found') throw new HdkError('not_found');
  if (outcome === 'not_allowed') throw new HdkError('forbidden');
}

/** Автор возвращает утверждённую версию в черновик: утверждение сбрасывается (ТЗ 18.7). */
export async function withdrawApproval(ctx: StaffContext, input: unknown): Promise<void> {
  const data = parse(z.strictObject(versionRef), input);
  const outcome = await run(ctx, async (tx) => {
    const { article, level } = await articleAt(tx, data.number, 2);
    return withdrawTx(tx, article, { locale: data.locale, versionId: data.versionId, userId: ctx.actor.userId, level });
  });
  if (outcome === 'not_found') throw new HdkError('not_found');
  if (outcome === 'not_allowed') throw new HdkError('forbidden');
  if (outcome === 'conflict') throw new HdkError('conflict');
}

/** Отклонить версию: черновик автор, версию на проверке, утверждённую и запланированную управляющий. */
export async function rejectVersion(ctx: StaffContext, input: unknown): Promise<void> {
  const data = parse(z.strictObject(versionRef), input);
  const outcome = await run(ctx, async (tx) => {
    const { article, level } = await articleAt(tx, data.number, 2);
    return rejectTx(tx, article, { locale: data.locale, versionId: data.versionId, level });
  });
  if (outcome === 'not_found') throw new HdkError('not_found');
  if (outcome === 'not_allowed') throw new HdkError('forbidden');
  if (outcome === 'conflict') throw new HdkError('conflict');
}

/**
 * Кого можно назначить на шаг рабочей версии языка (решение 7 плана K2): действующие сотрудники с уровнем рецензента в
 * пространстве статьи, без авторов версии при self_publish false, на последнем шаге по final_roles. Справочник
 * сотрудников читается до транзакции актора (его берёт система).
 */
export async function reviewersFor(ctx: StaffContext, input: unknown): Promise<StaffMember[]> {
  const data = parse(z.strictObject({ number, locale: locale.optional(), step: z.int().min(1).max(APPROVAL_STEPS_MAX) }), input);
  const directory = await listStaffDirectory(ctx);
  const allowed = await run(ctx, async (tx) => {
    const { article } = await articleAt(tx, data.number, 2);
    const versionId = await workingVersionIdTx(tx, article.articleId, data.locale ?? article.originalLocale);
    if (!versionId) return new Set<string>();
    return allowedReviewersTx(tx, article, { versionId, step: data.step, requestedBy: ctx.actor.userId, candidates: directory.map((m) => m.userId) });
  });
  return directory.filter((m) => allowed.has(m.userId));
}

/**
 * Кому можно поручить последующую проверку срочной правки или отката (KB-44; находка B5, решение 0216): сотрудники с
 * уровнем рецензента в пространстве статьи, кроме самого публикующего. Ту же проверку повторяют публикация и откат.
 */
export async function followUpReviewersFor(ctx: StaffContext, input: unknown): Promise<StaffMember[]> {
  const data = parse(z.strictObject({ number }), input);
  const directory = await listStaffDirectory(ctx);
  const allowed = await run(ctx, async (tx) => {
    const { article } = await articleAt(tx, data.number, 1);
    return followUpCandidatesTx(tx, article, { candidates: directory.map((m) => m.userId), userId: ctx.actor.type === 'staff' ? ctx.actor.userId : '' });
  });
  return directory.filter((m) => allowed.has(m.userId));
}

/** Рецензия рабочей версии языка для страницы рецензии и редактора: строки шагов и замечания с ответами. */
export async function reviewOf(ctx: StaffContext, input: unknown): Promise<ReviewView | null> {
  const data = parse(z.strictObject({ number, locale: locale.optional() }), input);
  return run(ctx, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) return null;
    return reviewViewTx(tx, article, (data.locale ?? article.originalLocale) as Locale);
  });
}

export { FLOW_NOTICE_KINDS, type FlowNoticeKind, flowNoticePath } from '../core/flow-notify';
