import 'server-only';
import { requireStaff } from './guards';
import { and, gte, inArray, isNotNull, lt, eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { monthSpendTx } from '../core/runs';
import { HdaError } from '../error';
import { AI_FLAG_REASONS, AI_REVIEW_RESULTS } from '../pref';
import { aiRuns } from '../schema';

// Для отчёта по сообщениям нужна точная связь с ответом первой линии. Не подбираем по времени.
// Идентификаторы нужны только для соединения внутри запроса под правами сотрудника.
export const firstLineAnswerReviews = sql`
  select run_id,ticket_id,org_id,flagged_by is not null flagged,
    case when ${inArray(aiRuns.flagReason, [...AI_FLAG_REASONS])} then flag_reason else 'other' end flag_reason,
    case when review_result is null then null
      when ${inArray(aiRuns.reviewResult, [...AI_REVIEW_RESULTS])} then review_result else 'other' end review_result
  from hda_runs where purpose='first_line' and decision='answer'`;

// Модуль hda, слой api: показатели помощника по журналу вызовов (план M5b, задача 10; FR-MET-06, FR-AI-16, FR-SOL-19).
// Ответы решением и отмеченные неверными за период (покрывающий индекс hda_runs_i12, HDA2 М12), расход за текущий месяц по Ташкенту,
// сколько раз помощник ответил каждым решением (индекс hda_runs_i9). Только сотрудники.

export type AssistantRunStats = { answers: number; flagged: number; flaggedPercent: number | null; spentMonthUsd: number };

export async function assistantRunStats(ctx: StaffContext, range: { from: Date; to: Date }): Promise<AssistantRunStats> {
  requireStaff(ctx);
  const parsed = z.strictObject({ from: z.date(), to: z.date() }).safeParse(range);
  if (!parsed.success) throw new HdaError('invalid_input');
  return withActor(ctx.actor, async (tx) => {
    const [row] = await tx
      .select({
        answers: sql<number>`count(*) filter (where ${aiRuns.decision} = 'answer')::int`,
        flagged: sql<number>`count(*) filter (where ${aiRuns.decision} = 'answer' and ${aiRuns.flaggedBy} is not null)::int`,
      })
      .from(aiRuns)
      .where(and(isNotNull(aiRuns.decision), gte(aiRuns.createdOn, parsed.data.from), lt(aiRuns.createdOn, parsed.data.to)));
    const answers = row?.answers ?? 0;
    const flagged = row?.flagged ?? 0;
    const spend = await monthSpendTx(tx);
    return { answers, flagged, flaggedPercent: answers > 0 ? (flagged / answers) * 100 : null, spentMonthUsd: Math.round(spend.total * 1e6) / 1e6 };
  });
}

/**
 * Сколько раз помощник ответил каждым решением (FR-SOL-19): по идентификатору статьи. Нет ответов: ключа нет. С
 * periodDays (веха K8, KB-53) только ответы за последние 7, 30 или 90 суток.
 */
export async function assistantUseCounts(ctx: StaffContext, articleIds: readonly string[], periodDays: 7 | 30 | 90 | null = null): Promise<Map<string, number>> {
  requireStaff(ctx);
  const ids = z.array(z.uuid()).max(500).parse([...new Set(articleIds)]);
  const period = z.union([z.literal(7), z.literal(30), z.literal(90), z.null()]).parse(periodDays);
  if (ids.length === 0) return new Map();
  const rows = await withActor(ctx.actor, (tx) =>
    tx
      .select({ solutionId: aiRuns.solutionId, count: sql<number>`count(*)::int` })
      .from(aiRuns)
      .where(and(eq(aiRuns.decision, 'answer'), inArray(aiRuns.solutionId, ids), period ? sql`${aiRuns.createdOn} > now() - make_interval(days => ${period})` : undefined))
      .groupBy(aiRuns.solutionId),
  );
  return new Map(rows.flatMap((r) => (r.solutionId ? [[r.solutionId, r.count] as const] : [])));
}

export type PilotRunStats = { answers: number; flagged: number; costUsd: number };

/**
 * Ответы помощника, отмеченные неверными (FR-AI-16), и расход на AI (FR-MET-06) по вызовам периода пилотных
 * организаций (план M9, задача 3, решение 13). Только числа; вызовы без организации в пилот не входят.
 */
export async function pilotRunStats(ctx: StaffContext, input: { from: Date; to: Date; orgIds: readonly string[] }): Promise<PilotRunStats> {
  requireStaff(ctx);
  const parsed = z.strictObject({ from: z.date(), to: z.date(), orgIds: z.array(z.uuid()).max(100) }).safeParse({ ...input, orgIds: [...input.orgIds] });
  if (!parsed.success) throw new HdaError('invalid_input');
  if (parsed.data.orgIds.length === 0) return { answers: 0, flagged: 0, costUsd: 0 };
  const [row] = await withActor(ctx.actor, (tx) =>
    tx
      .select({
        answers: sql<number>`count(*) filter (where ${aiRuns.decision} = 'answer')::int`,
        flagged: sql<number>`count(*) filter (where ${aiRuns.decision} = 'answer' and ${aiRuns.flaggedBy} is not null)::int`,
        costUsd: sql<string>`coalesce(sum(${aiRuns.costUsd}), 0)::text`,
      })
      .from(aiRuns)
      .where(and(inArray(aiRuns.orgId, parsed.data.orgIds), gte(aiRuns.createdOn, parsed.data.from), lt(aiRuns.createdOn, parsed.data.to))),
  );
  return { answers: row?.answers ?? 0, flagged: row?.flagged ?? 0, costUsd: Math.round(Number(row?.costUsd ?? 0) * 1e6) / 1e6 };
}
