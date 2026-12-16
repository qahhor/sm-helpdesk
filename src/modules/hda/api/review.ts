import 'server-only';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { cleanUserText } from '@/modules/hdc/pref';
import { aiAnswerMessage, lowRatedAiTickets, ticketsForAiReview } from '@/modules/hdt/api/ai-review';
import { HdaError } from '../error';
import { AI_FLAG_REASONS, AI_REVIEW_RESULTS, AI_REVIEW_SAMPLE_DAYS, AI_REVIEW_SAMPLE_SIZE, type AiFlagReason, type AiReviewResult } from '../pref';
import { aiRuns } from '../schema';
import { requireAiWriter } from '../roles';

// Модуль hda, слой api: отметка неверных ответов помощника и список разбора (план M5b, задача 8; FR-AI-16). Отметку
// ставит сотрудник, который ведёт обращения; итог разбора пишут вторая линия, care и администратор. Оба действия с
// записью журнала аудита той же транзакцией. Клиент строк журнала вызовов не видит (политики миграций 0072, 0094).

const REVIEW_ROLES: readonly string[] = ['agent_l2', 'care', 'admin'];

function requireStaff(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff') throw new HdaError('forbidden');
}

const flagInput = z.strictObject({
  messageId: z.uuid(),
  reason: z.enum(AI_FLAG_REASONS),
  comment: z.string().max(2000).optional().default(''),
});

/** "Отметить ответ как неверный" у сообщения помощника с ответом решением или вопросом. */
export async function flagAiAnswer(ctx: StaffContext, input: unknown): Promise<void> {
  requireAiWriter(ctx);
  const parsed = flagInput.safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  const comment = cleanUserText(parsed.data.comment).trim().slice(0, 500);
  const message = await aiAnswerMessage(ctx, parsed.data.messageId);
  if (!message) throw new HdaError('invalid_input');
  await withActor(ctx.actor, async (tx) => {
    const run = await runOfMessageTx(tx, message, { lock: true });
    if (!run) throw new HdaError('invalid_input');
    // Отметка одна (HDA1, часть Д): повтор не перезаписывает чужую причину без следа, а отказывает.
    if (run.flaggedBy) throw new HdaError('conflict');
    await tx
      .update(aiRuns)
      .set({ flaggedBy: ctx.actor.userId, flaggedOn: new Date(), flagReason: parsed.data.reason, flagComment: comment === '' ? null : comment })
      .where(eq(aiRuns.runId, run.runId));
    await writeAudit(tx, { action: 'ticket.ai_answer_flagged', objectType: 'ticket', objectId: message.ticketId, orgId: message.orgId, diff: { runId: run.runId, reason: parsed.data.reason } });
  });
}

type Tx = Parameters<Parameters<typeof withActor>[1]>[0];

/** Вызов, по которому написано сообщение: ответ или вопрос этого обращения, ближайший по времени к сообщению. */
async function runOfMessageTx(tx: Tx, message: { ticketId: string; createdOn: Date }, opts: { lock?: boolean } = {}) {
  const query = tx
    .select({ runId: aiRuns.runId, flaggedBy: aiRuns.flaggedBy, flaggedOn: aiRuns.flaggedOn, flagReason: aiRuns.flagReason })
    .from(aiRuns)
    .where(and(eq(aiRuns.ticketId, message.ticketId), inArray(aiRuns.decision, ['answer', 'clarify'])))
    .orderBy(sql`abs(extract(epoch from ${aiRuns.createdOn} - ${message.createdOn.toISOString()}::timestamptz))`)
    .limit(1);
  const [run] = opts.lock ? await query.for('update') : await query;
  return run ?? null;
}

export type AiAnswerFlag = { reason: AiFlagReason; flaggedOn: Date; byMe: boolean };

/**
 * Текущая отметка ответа помощника (HDA1, часть Д): причина, когда и своя ли. Блок у сообщения показывает её вместо
 * формы. Не отмечен или сообщение не ответ помощника: null. Только сотрудники.
 */
export async function aiAnswerFlag(ctx: StaffContext, input: unknown): Promise<AiAnswerFlag | null> {
  requireStaff(ctx);
  const parsed = z.strictObject({ messageId: z.uuid() }).safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  const message = await aiAnswerMessage(ctx, parsed.data.messageId);
  if (!message) return null;
  const run = await withActor(ctx.actor, (tx) => runOfMessageTx(tx, message));
  if (!run?.flaggedBy || !run.flaggedOn || !(AI_FLAG_REASONS as readonly string[]).includes(run.flagReason ?? '')) return null;
  return { reason: run.flagReason as AiFlagReason, flaggedOn: run.flaggedOn, byMe: run.flaggedBy === ctx.actor.userId };
}

/** Итог разбора отмеченного или выбранного ответа. */
export async function reviewAiAnswer(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  if (!REVIEW_ROLES.includes(ctx.actor.staffRole)) throw new HdaError('forbidden');
  const parsed = z.strictObject({ runId: z.uuid(), result: z.enum(AI_REVIEW_RESULTS) }).safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  await withActor(ctx.actor, async (tx) => {
    const [row] = await tx
      .update(aiRuns)
      .set({ reviewResult: parsed.data.result })
      .where(and(eq(aiRuns.runId, parsed.data.runId), inArray(aiRuns.decision, ['answer', 'clarify'])))
      .returning({ ticketId: aiRuns.ticketId, orgId: aiRuns.orgId });
    if (!row) throw new HdaError('invalid_input');
    await writeAudit(tx, {
      action: 'ticket.ai_answer_reviewed',
      objectType: 'ticket',
      ...(row.ticketId ? { objectId: row.ticketId } : {}),
      ...(row.orgId ? { orgId: row.orgId } : {}),
      diff: { runId: parsed.data.runId, result: parsed.data.result },
    });
  });
}

export type AiReviewRow = {
  runId: string;
  ticketId: string;
  number: number;
  solutionId: string | null;
  /** Номер показанного решения из найденных этим вызовом. */
  solutionNumber: number | null;
  flagReason: AiFlagReason | null;
  flagComment: string | null;
  reviewResult: AiReviewResult | null;
  rating: number | null;
  createdOn: Date;
};

const REVIEW_PAGE = 100;
const reviewInput = z.strictObject({
  /** open: только неразобранные (по умолчанию), all: все. */
  scope: z.enum(['open', 'all']).default('open'),
  /** Курсор отмеченных: время отметки и вызов последней строки прошлой страницы, "ISO,uuid". */
  before: z
    .string()
    .regex(/^[0-9T:.\-]+Z,[0-9a-f-]{36}$/)
    .optional(),
  limit: z.int().min(1).max(REVIEW_PAGE).default(REVIEW_PAGE),
});

/**
 * Список разбора: отмеченные ответы, ответы в обращениях с оценкой ниже 4, выборка последних двух недель (15.6).
 * HDA1, часть Д (находка Б8): по умолчанию только неразобранные, отмеченные листаются курсором nextBefore, оценки и
 * выборка от новых к старым.
 */
export async function aiReviewList(
  ctx: StaffContext,
  input: unknown = {},
): Promise<{ flagged: AiReviewRow[]; lowRated: AiReviewRow[]; sample: AiReviewRow[]; nextBefore: string | null }> {
  requireStaff(ctx);
  const parsedInput = reviewInput.safeParse(input);
  if (!parsedInput.success) throw new HdaError('invalid_input');
  const { scope, before, limit } = parsedInput.data;
  const open = scope === 'open' ? isNull(aiRuns.reviewResult) : undefined;
  const [beforeOn, beforeRun] = before ? before.split(',') : [];
  const after = beforeOn && beforeRun ? or(lt(aiRuns.flaggedOn, new Date(beforeOn)), and(eq(aiRuns.flaggedOn, new Date(beforeOn)), lt(aiRuns.runId, beforeRun))) : undefined;
  const lowIds = await lowRatedAiTickets(ctx);
  const select = {
    runId: aiRuns.runId,
    ticketId: aiRuns.ticketId,
    solutionId: aiRuns.solutionId,
    found: aiRuns.found,
    flagReason: aiRuns.flagReason,
    flagComment: aiRuns.flagComment,
    reviewResult: aiRuns.reviewResult,
    createdOn: aiRuns.createdOn,
    flaggedOn: aiRuns.flaggedOn,
  };
  const { flagged, lowRated, sample } = await withActor(ctx.actor, async (tx) => ({
    flagged: await tx
      .select(select)
      .from(aiRuns)
      .where(and(isNotNull(aiRuns.flaggedBy), open, after))
      .orderBy(desc(aiRuns.flaggedOn), desc(aiRuns.runId))
      .limit(limit),
    lowRated:
      lowIds.length > 0
        ? await tx
            .select(select)
            .from(aiRuns)
            .where(and(inArray(aiRuns.ticketId, lowIds), eq(aiRuns.decision, 'answer'), open))
            .orderBy(desc(aiRuns.createdOn))
            .limit(REVIEW_PAGE)
        : [],
    sample: await tx
      .select(select)
      .from(aiRuns)
      .where(and(eq(aiRuns.decision, 'answer'), gte(aiRuns.createdOn, sql`now() - make_interval(days => ${AI_REVIEW_SAMPLE_DAYS})`), open))
      .orderBy(desc(aiRuns.createdOn))
      .limit(AI_REVIEW_SAMPLE_SIZE),
  }));
  const last = flagged.length === limit ? flagged.at(-1) : undefined;
  const nextBefore = last?.flaggedOn ? `${last.flaggedOn.toISOString()},${last.runId}` : null;
  const ids = [...flagged, ...lowRated, ...sample].flatMap((r) => (r.ticketId ? [r.ticketId] : []));
  const facts = await ticketsForAiReview(ctx, ids);
  const toRows = (rows: typeof flagged): AiReviewRow[] =>
    rows.flatMap((r) => {
      const ticket = r.ticketId ? facts.get(r.ticketId) : undefined;
      if (!r.ticketId || !ticket) return [];
      return [
        {
          runId: r.runId,
          ticketId: r.ticketId,
          number: ticket.number,
          solutionId: r.solutionId,
          solutionNumber: r.found?.find((f) => f.articleId === r.solutionId)?.number ?? null,
          flagReason: (AI_FLAG_REASONS as readonly string[]).includes(r.flagReason ?? '') ? (r.flagReason as AiFlagReason) : null,
          flagComment: r.flagComment,
          reviewResult: (AI_REVIEW_RESULTS as readonly string[]).includes(r.reviewResult ?? '') ? (r.reviewResult as AiReviewResult) : null,
          rating: ticket.rating,
          createdOn: r.createdOn,
        },
      ];
    });
  return { flagged: toRows(flagged), lowRated: toRows(lowRated), sample: toRows(sample), nextBefore };
}

export { isHdaError } from '../error';
