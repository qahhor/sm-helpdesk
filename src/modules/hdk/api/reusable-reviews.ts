import 'server-only';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { listStaffDirectory, type StaffMember } from '@/modules/hdu/api/staff-lookup';
import { blockByIdTx } from '../core/reusable';
import { blockOfReviewTx, blockReviewerCandidatesTx, type BlockReviewView, blockReviewViewTx, decideBlockReviewTx, requestBlockReviewTx } from '../core/reusable-reviews';
import { levelTx } from '../core/spaces';
import { HdkError } from '../error';
import { APPROVAL_STEPS_MAX, KB_LEVELS, REVIEW_COMMENT_MAX } from '../pref';

// Модуль hdk, слой api: согласование повторно используемого блока публичной статьи (W15, строка A2.1; решение 0225).
// Точки входа только для сотрудника. Текст блока, который стоит в публичной статье, проходит шаги правил пространств
// этих статей: отправляет автор (уровень 2 в пространстве блока), решает назначенный рецензент (уровень 3 в
// пространствах публичных статей блока). Права проверяют и код (ответ кодом), и база (политики и триггеры миграции
// 0175). Журнал аудита и уведомления той же транзакцией.

export type { BlockReviewView } from '../core/reusable-reviews';
export { BLOCK_NOTICE_KINDS, type BlockNoticeKind, blockNoticePath } from '../core/flow-notify';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

/** Отказ базы (триггер или политика) это "нет прав"; гонка за единственный ждущий запрос версии это конфликт. */
async function run<T>(ctx: StaffContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  try {
    return await withActor(ctx.actor, fn);
  } catch (error) {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    if (pgCode(error) === '23505') throw new HdkError('conflict');
    throw error;
  }
}

const locale = z.enum(LOCALES);
const blockRef = { blockId: z.uuid(), locale };

/** Автор отправляет черновик языка блока на проверку выбранному рецензенту: шаг 1 нового раунда. */
export async function requestBlockReview(ctx: StaffContext, input: unknown): Promise<{ round: number }> {
  const data = parse(z.strictObject({ ...blockRef, reviewerId: z.uuid() }), input);
  const outcome = await run(ctx, async (tx) => {
    const block = await blockByIdTx(tx, data.blockId);
    if (!block) throw new HdkError('not_found');
    if (block.status !== 'active') throw new HdkError('conflict');
    if ((await levelTx(tx, block.spaceId)) < KB_LEVELS.author) throw new HdkError('forbidden');
    return requestBlockReviewTx(tx, block, { locale: data.locale, reviewerId: data.reviewerId, userId: ctx.actor.userId });
  });
  if (outcome.status === 'no_draft') throw new HdkError('not_found');
  // Блок не стоит в публичной статье: шаги правила ему не нужны, публикует второй сотрудник.
  if (outcome.status === 'not_required') throw new HdkError('conflict');
  if (outcome.status === 'reviewer_not_allowed') throw new HdkError('invalid_input');
  return { round: outcome.round };
}

const decideInput = z.strictObject({
  reviewId: z.uuid(),
  decision: z.enum(['approve', 'return']),
  nextReviewerId: z.uuid().optional(),
  customerDataChecked: z.boolean().optional(),
  note: z.string().trim().min(1).max(REVIEW_COMMENT_MAX).optional(),
});

/** Решение назначенного рецензента: утвердить шаг (не последнему нужен следующий рецензент) или вернуть с причиной. */
export async function decideBlockReview(ctx: StaffContext, input: unknown): Promise<{ final: boolean }> {
  const data = parse(decideInput, input);
  const outcome = await run(ctx, async (tx) => {
    // Строка не видна (блок не виден): её нет.
    if (!(await blockOfReviewTx(tx, data.reviewId))) throw new HdkError('not_found');
    return decideBlockReviewTx(tx, { ...data, userId: ctx.actor.userId });
  });
  if (outcome.status === 'not_found') throw new HdkError('not_found');
  if (outcome.status === 'not_reviewer') throw new HdkError('forbidden');
  if (outcome.status === 'not_pending') throw new HdkError('conflict');
  if (outcome.status === 'invalid') throw new HdkError('invalid_input');
  return { final: outcome.final };
}

/** Проверка черновика языка блока: нужна ли, сколько шагов, строки шагов. Блок не виден: null. */
export async function blockReviewOf(ctx: StaffContext, input: unknown): Promise<BlockReviewView | null> {
  const data = parse(z.strictObject(blockRef), input);
  return run(ctx, async (tx) => {
    const block = await blockByIdTx(tx, data.blockId);
    if (!block) return null;
    return blockReviewViewTx(tx, block.blockId, data.locale);
  });
}

/**
 * Кого можно назначить на шаг проверки черновика языка блока: сотрудники с уровнем рецензента во всех пространствах
 * публичных статей блока, не авторы текста, не отправивший и не проверявшие другой шаг раунда; на последнем шаге
 * правила по final_roles. Справочник сотрудников читается до транзакции актора (его берёт система).
 */
export async function blockReviewersFor(ctx: StaffContext, input: unknown): Promise<StaffMember[]> {
  const data = parse(z.strictObject({ ...blockRef, step: z.int().min(1).max(APPROVAL_STEPS_MAX) }), input);
  const directory = await listStaffDirectory(ctx);
  const allowed = await run(ctx, async (tx) => {
    const block = await blockByIdTx(tx, data.blockId);
    if (!block) throw new HdkError('not_found');
    return blockReviewerCandidatesTx(tx, block.blockId, data.locale, { step: data.step, requestedBy: ctx.actor.userId, candidates: directory.map((m) => m.userId) });
  });
  return directory.filter((m) => allowed.has(m.userId));
}
