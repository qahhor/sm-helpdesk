import 'server-only';
import { asc, eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { HdaError } from '../error';
import type { AiDecision, AiHandoffReason, AiOutcome, AiPurpose } from '../pref';
import { aiRuns } from '../schema';

// Модуль hda, слой api: "Ход ответа Теза" на странице обращения сотрудника (план GAP1, пункт CR-5; решение 0522; идея
// Hugo Observability). Шкала вызовов модели по обращению из журнала hda_runs: цель, итог, решение кода, причина
// передачи, уверенность, найденные решения с оценкой, время и стоимость. Журнал не хранит текста запроса и ответа
// (поправка 101, решение 0334), поэтому и шкала без текста: в модель ничего нового не уходит. Только сотрудники:
// клиенту журнал не виден и политикой RLS (hda_runs_internal_select).

/** Строк шкалы на обращение: больше на одном обращении не бывает без сбоя, сверх показывается число. */
export const AI_TRACE_LIMIT = 50;

export type AiTraceStep = {
  at: Date;
  purpose: AiPurpose;
  model: string | null;
  outcome: AiOutcome;
  decision: AiDecision | null;
  handoffReason: AiHandoffReason | null;
  confidence: number | null;
  found: { number: number; score: number }[];
  latencyMs: number;
  costUsd: number;
  errorCode: string | null;
  flagged: boolean;
};

export type AiTrace = { steps: AiTraceStep[]; total: { count: number; latencyMs: number; costUsd: number } };

export async function ticketAiTrace(ctx: StaffContext, input: unknown): Promise<AiTrace> {
  if (ctx?.actor?.type !== 'staff') throw new HdaError('forbidden');
  const parsed = z.strictObject({ ticketId: z.uuid() }).safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  const { rows, total } = await withActor(ctx.actor, async (tx) => ({
    rows: await tx
      .select({
        at: aiRuns.createdOn,
        purpose: aiRuns.purpose,
        model: aiRuns.model,
        outcome: aiRuns.outcome,
        decision: aiRuns.decision,
        handoffReason: aiRuns.handoffReason,
        confidence: aiRuns.confidence,
        found: aiRuns.found,
        latencyMs: aiRuns.latencyMs,
        costUsd: aiRuns.costUsd,
        errorCode: aiRuns.errorCode,
        flaggedOn: aiRuns.flaggedOn,
      })
      .from(aiRuns)
      .where(eq(aiRuns.ticketId, parsed.data.ticketId))
      .orderBy(asc(aiRuns.createdOn), asc(aiRuns.runId))
      .limit(AI_TRACE_LIMIT),
    // Итог по всем вызовам обращения, а не по показанным (HDA2, У14): шкала обрезана пределом.
    total: (
      await tx
        .select({ count: sql<number>`count(*)::int`, latencyMs: sql<number>`coalesce(sum(${aiRuns.latencyMs}), 0)::bigint`, costUsd: sql<string>`coalesce(sum(${aiRuns.costUsd}), 0)` })
        .from(aiRuns)
        .where(eq(aiRuns.ticketId, parsed.data.ticketId))
    )[0],
  }));
  const steps = rows.map((row) => ({
    at: row.at,
    purpose: row.purpose,
    model: row.model,
    outcome: row.outcome,
    decision: row.decision,
    handoffReason: row.handoffReason,
    confidence: row.confidence === null ? null : Number(row.confidence),
    found: (row.found ?? []).map((f) => ({ number: f.number, score: f.score })),
    latencyMs: row.latencyMs,
    costUsd: Number(row.costUsd),
    errorCode: row.errorCode,
    flagged: row.flaggedOn !== null,
  }));
  return { steps, total: { count: Number(total?.count ?? 0), latencyMs: Number(total?.latencyMs ?? 0), costUsd: Number(total?.costUsd ?? 0) } };
}
