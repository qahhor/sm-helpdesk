import 'server-only';
import { searchText } from '@/db/search';
import { runOfMessageTx } from '../core/runs';
import { requireStaff } from './guards';
import { REVIEW_ROLES } from '../roles';
import { and, desc, eq, gte, inArray, isNotNull, isNull, notInArray, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { cleanUserText } from '@/modules/hdc/pref';
import { reviewTicketIds, aiAnswerMessage, aiMessagesOfRuns, lowRatedAiTickets, ticketsForAiReview } from '@/modules/hdt/api/ai-review';
import { HdaError } from '../error';
import { AI_FLAG_REASONS, AI_HANDOFF_REASONS, AI_REVIEW_RESULTS, AI_REVIEW_SAMPLE_DAYS, AI_REVIEW_SAMPLE_SIZE, type AiFlagReason, type AiHandoffReason, type AiReviewResult } from '../pref';
import { aiRuns } from '../schema';
import { requireAiWriter } from '../roles';

// Модуль hda, слой api: отметка неверных ответов помощника и список разбора (план M5b, задача 8; FR-AI-16). Отметку
// ставит сотрудник, который ведёт обращения; итог разбора пишут вторая линия, care и администратор. Оба действия с
// записью журнала аудита той же транзакцией. Клиент строк журнала вызовов не видит (политики миграций 0072, 0094).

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

/**
 * Итог разбора отмеченного или выбранного ответа. expected: итог, который видел сотрудник (null: не разобран). Итог уже
 * сменил другой: conflict, чужой итог не перезаписывается молча (HDA2, Б10).
 */
export async function reviewAiAnswer(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  if (!REVIEW_ROLES.includes(ctx.actor.staffRole)) throw new HdaError('forbidden');
  const parsed = z.strictObject({ runId: z.uuid(), result: z.enum(AI_REVIEW_RESULTS), expected: z.enum(AI_REVIEW_RESULTS).nullable() }).safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  await withActor(ctx.actor, async (tx) => {
    const [row] = await tx
      .update(aiRuns)
      .set({ reviewResult: parsed.data.result })
      .where(
        and(
          eq(aiRuns.runId, parsed.data.runId),
          inArray(aiRuns.decision, ['answer', 'clarify']),
          parsed.data.expected === null ? isNull(aiRuns.reviewResult) : eq(aiRuns.reviewResult, parsed.data.expected),
        ),
      )
      .returning({ ticketId: aiRuns.ticketId, orgId: aiRuns.orgId });
    if (!row) {
      const [exists] = await tx.select({ id: aiRuns.runId }).from(aiRuns).where(and(eq(aiRuns.runId, parsed.data.runId), inArray(aiRuns.decision, ['answer', 'clarify']))).limit(1);
      throw new HdaError(exists ? 'conflict' : 'invalid_input');
    }
    await writeAudit(tx, {
      action: 'ticket.ai_answer_reviewed',
      objectType: 'ticket',
      ...(row.ticketId ? { objectId: row.ticketId } : {}),
      ...(row.orgId ? { orgId: row.orgId } : {}),
      diff: { runId: parsed.data.runId, result: parsed.data.result, ...(parsed.data.expected ? { was: parsed.data.expected } : {}) },
    });
  });
}

export type AiReviewRow = {
  runId: string;
  ticketId: string;
  number: number;
  title: string;
  solutionId: string | null;
  /** Номер показанного решения из найденных этим вызовом. */
  solutionNumber: number | null;
  /** Вид ответа: решение или уточняющий вопрос (HDA2, У6). */
  decision: 'answer' | 'clarify' | null;
  /** Уверенность модели, доля от 0 до 1. */
  confidence: number | null;
  /** Что было после ответа: причина передачи обращения сотруднику, если помощник его передал. */
  handoffReason: AiHandoffReason | null;
  /** Сообщение помощника с этим ответом: ссылка из строки. */
  messageId: string | null;
  flagReason: AiFlagReason | null;
  flagComment: string | null;
  reviewResult: AiReviewResult | null;
  rating: number | null;
  createdOn: Date;
};

/** Списки разбора (HDA2, У6): отмеченные, ответы в обращениях с оценкой ниже 4, выборка последних двух недель. */
export const AI_REVIEW_LISTS = ['flagged', 'low_rated', 'sample'] as const;
export type AiReviewList = (typeof AI_REVIEW_LISTS)[number];

export const REVIEW_SCOPES = ['open','all','reviewed',...AI_REVIEW_RESULTS] as const;
export type ReviewScope = (typeof REVIEW_SCOPES)[number];
export type ReviewCounts = Record<'open' | AiReviewResult, number>;
export const reviewCursor = z.string().refine(value => {
  const parts = value.split(',');
  return parts.length === 2 && z.iso.datetime().safeParse(parts[0]).success && z.uuid().safeParse(parts[1]).success;
});
const REVIEW_PAGE = 100;
const reviewInput = z.strictObject({
  q: z.string().trim().max(100).optional(),
  list: z.enum(AI_REVIEW_LISTS).default('flagged'),
  scope: z.enum(REVIEW_SCOPES).default('open'),
  reason: z.enum(AI_FLAG_REASONS).optional(),
  decision: z.enum(['answer','clarify']).optional(),
  /** Курсор списка: время (отметки у отмеченных, вызова у остальных) и вызов последней строки прошлой страницы, "ISO,uuid". */
  before: reviewCursor.optional(),
  limit: z.int().min(1).max(REVIEW_PAGE).optional(),
});

/**
 * Один список разбора страницей (HDA2, У6, решение 0568): у каждого списка свой курсор nextBefore. Вызов стоит только в
 * одном списке: отмеченный не попадает в оценки и выборку, ответ в обращении с низкой оценкой не попадает в выборку.
 * HDA1, часть Д (находка Б8): по умолчанию только неразобранные, от новых к старым.
 */
export async function aiReviewList(ctx: StaffContext, input: unknown = {}): Promise<{ rows: AiReviewRow[]; nextBefore: string | null; totals: ReviewCounts }> {
  requireStaff(ctx);
  const parsedInput = reviewInput.safeParse(input);
  if (!parsedInput.success) throw new HdaError('invalid_input');
  const { list, scope, before, q, reason, decision } = parsedInput.data;
  const limit = parsedInput.data.limit ?? (list === 'sample' ? AI_REVIEW_SAMPLE_SIZE : REVIEW_PAGE);
  const status = scope === 'open' ? isNull(aiRuns.reviewResult)
    : scope === 'reviewed' ? isNotNull(aiRuns.reviewResult)
    : scope === 'all' ? undefined : eq(aiRuns.reviewResult, scope);
  // Время курсора: отметка у отмеченных, вызов у остальных.
  const at = list === 'flagged' ? aiRuns.flaggedOn : aiRuns.createdOn;
  const [beforeOn, beforeRun] = before ? before.split(',') : [];
  // Сравнение на стороне PostgreSQL сохраняет микросекунды, в том числе для соседних ответов.
  const after = beforeOn && beforeRun
    ? sql`(${at}, ${aiRuns.runId}) < (${beforeOn}::timestamptz, ${beforeRun}::uuid)` : undefined;
  const lowIds = list === 'flagged' ? [] : await lowRatedAiTickets(ctx);
  const select = {
    runId: aiRuns.runId,
    ticketId: aiRuns.ticketId,
    solutionId: aiRuns.solutionId,
    found: aiRuns.found,
    decision: aiRuns.decision,
    confidence: aiRuns.confidence,
    flagReason: aiRuns.flagReason,
    flagComment: aiRuns.flagComment,
    reviewResult: aiRuns.reviewResult,
    createdOn: aiRuns.createdOn,
    cursorAt: sql<string>`to_char(${at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  };
  const totals: ReviewCounts = {open:0, solution_fixed:0, threshold_raised:0, no_change:0};
  if (list === 'low_rated' && lowIds.length === 0) return {rows:[], totals, nextBefore:null};
  const group = list === 'flagged' ? isNotNull(aiRuns.flaggedBy) : and(
    eq(aiRuns.decision, 'answer'),
    isNull(aiRuns.flaggedBy),
    list === 'low_rated' ? inArray(aiRuns.ticketId, lowIds) : and(
      gte(aiRuns.createdOn, sql`now() - make_interval(days => ${AI_REVIEW_SAMPLE_DAYS})`),
      lowIds.length ? notInArray(aiRuns.ticketId, lowIds) : undefined,
    ),
  );
  // Считаем ответы, а не обращения. Фильтр итога и курсор не меняют основание процентов.
  const match = and(
    group,
    sql`${aiRuns.ticketId} in (${reviewTicketIds(ctx)})`,
    reason ? eq(aiRuns.flagReason, reason) : undefined,
    decision ? eq(aiRuns.decision, decision) : undefined,
    q ? or(
      sql`${aiRuns.ticketId} in (${reviewTicketIds(ctx,q)})`,
      searchText(aiRuns.flagComment,q), searchText(aiRuns.flagReason,q),
    ) : undefined,
  );
  const batch = await withActor(ctx.actor, async tx => {
    const groups = await tx.select({result:aiRuns.reviewResult, count:sql<number>`count(*)::int`})
      .from(aiRuns).where(match).groupBy(aiRuns.reviewResult);
    for (const row of groups) {
      if (row.result === null) totals.open = row.count;
      else if ((AI_REVIEW_RESULTS as readonly string[]).includes(row.result)) totals[row.result as AiReviewResult] = row.count;
    }
    return tx.select(select).from(aiRuns).where(and(match,status,after))
      .orderBy(desc(at),desc(aiRuns.runId)).limit(limit+1);
  });
  const rows = batch.slice(0,limit);
  const last = batch.length > limit ? rows.at(-1) : undefined;
  const nextBefore = last?.cursorAt ? `${last.cursorAt},${last.runId}` : null;
  const ids = rows.flatMap((r) => (r.ticketId ? [r.ticketId] : []));
  const [facts, messages] = await Promise.all([
    ticketsForAiReview(ctx, ids),
    aiMessagesOfRuns(ctx, rows.flatMap((r) => (r.ticketId ? [{ runId: r.runId, ticketId: r.ticketId, createdOn: r.createdOn }] : []))),
  ]);
  const result = rows.flatMap((r): AiReviewRow[] => {
    const ticket = r.ticketId ? facts.get(r.ticketId) : undefined;
    if (!r.ticketId || !ticket) return [];
    const message = messages.get(r.runId);
    return [
      {
        runId: r.runId,
        ticketId: r.ticketId,
        number: ticket.number,
        title: ticket.title,
        solutionId: r.solutionId,
        solutionNumber: message?.solution && message.solution.id === r.solutionId ? message.solution.number
          : r.found?.find((f) => f.articleId === r.solutionId)?.number ?? null,
        decision: r.decision === 'answer' || r.decision === 'clarify' ? r.decision : null,
        confidence: r.confidence === null ? null : Number(r.confidence),
        handoffReason: (AI_HANDOFF_REASONS as readonly string[]).includes(ticket.aiHandoffReason ?? '') ? (ticket.aiHandoffReason as AiHandoffReason) : null,
        messageId: message?.messageId ?? null,
        flagReason: (AI_FLAG_REASONS as readonly string[]).includes(r.flagReason ?? '') ? (r.flagReason as AiFlagReason) : null,
        flagComment: r.flagComment,
        reviewResult: (AI_REVIEW_RESULTS as readonly string[]).includes(r.reviewResult ?? '') ? (r.reviewResult as AiReviewResult) : null,
        rating: ticket.rating,
        createdOn: r.createdOn,
      },
    ];
  });
  return { rows: result, nextBefore, totals };
}

export { REVIEW_ROLES };
export { isHdaError } from '../error';
