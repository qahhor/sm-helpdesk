import 'server-only';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { HdaError } from '../error';
import { aiRuns, candidateSources, solutionCandidates } from '../schema';

// Модуль hda, слой api: признаки (а) и (в) второго числа решения ТЗ 83 (план W9, задача 4, решение 0184). По
// обращениям: какими решениями ответил помощник первой линии и с какими решениями сотрудник объединил кандидатов,
// выросших из обращения. Только идентификаторы, без текстов. Только сотрудники.

/** Обращений за один вызов: вызывающий делит длинный список на части. */
export const COVERAGE_TICKETS_BATCH = 1000;

const input = z.strictObject({ ticketIds: z.array(z.uuid()).max(COVERAGE_TICKETS_BATCH) });

function parse(ctx: StaffContext, raw: { ticketIds: readonly string[] }): string[] {
  if (ctx?.actor?.type !== 'staff') throw new HdaError('forbidden');
  const parsed = input.safeParse({ ticketIds: [...new Set(raw?.ticketIds ?? [])] });
  if (!parsed.success) throw new HdaError('invalid_input');
  return parsed.data.ticketIds;
}

function group(rows: { ticketId: string | null; articleId: string | null }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.ticketId || !row.articleId) continue;
    const list = out.get(row.ticketId) ?? [];
    if (!list.includes(row.articleId)) list.push(row.articleId);
    out.set(row.ticketId, list);
  }
  return out;
}

/** Решения, которыми помощник первой линии ответил в обращении (ответ решением, в том числе с передачей после). */
export async function aiAnsweredTickets(ctx: StaffContext, raw: { ticketIds: readonly string[] }): Promise<Map<string, string[]>> {
  const ticketIds = parse(ctx, raw);
  if (ticketIds.length === 0) return new Map();
  const rows = await withActor(ctx.actor, (tx) =>
    tx
      .selectDistinct({ ticketId: aiRuns.ticketId, articleId: aiRuns.solutionId })
      .from(aiRuns)
      .where(and(eq(aiRuns.purpose, 'first_line'), isNotNull(aiRuns.solutionId), inArray(aiRuns.ticketId, ticketIds))),
  );
  return group(rows);
}

/** Решения, с которыми сотрудник объединил кандидата (status = merged), выросшего из обращения. */
export async function mergedCandidateTickets(ctx: StaffContext, raw: { ticketIds: readonly string[] }): Promise<Map<string, string[]>> {
  const ticketIds = parse(ctx, raw);
  if (ticketIds.length === 0) return new Map();
  const rows = await withActor(ctx.actor, (tx) =>
    tx
      .selectDistinct({ ticketId: candidateSources.ticketId, articleId: solutionCandidates.articleId })
      .from(candidateSources)
      .innerJoin(solutionCandidates, eq(solutionCandidates.candidateId, candidateSources.candidateId))
      .where(and(eq(solutionCandidates.status, 'merged'), isNotNull(solutionCandidates.articleId), inArray(candidateSources.ticketId, ticketIds))),
  );
  return group(rows);
}
