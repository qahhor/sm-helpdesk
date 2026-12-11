import 'server-only';
import { and, gt, inArray, sql } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { recordDecisionTx } from '../core/runs';
import { recordFoundTx } from '../core/triage';
import type { FoundRef } from '../schema';
import { type AiDecision, type AiHandoffReason, AI_KB_PURPOSES } from '../pref';
import { aiRuns } from '../schema';

// Модуль hda, слой api: решение кода по вызову первой линии в строке журнала (план M5b, решение 13). Только система.

export async function recordDecision(
  system: SystemActor,
  runId: string,
  decision: { decision: AiDecision; handoffReason?: AiHandoffReason | null; solutionId?: string | null; confidence?: number | null },
): Promise<void> {
  if (system.type !== 'system') throw new Error('hda: решение записывает только система');
  await withActor(system, (tx) => recordDecisionTx(tx, runId, decision));
}

/** Найденные решения вызова первой линии (номер и оценка) для блока AI сотрудника (план M5b, задача 7). */
export async function recordFound(system: SystemActor, runId: string, found: FoundRef[]): Promise<void> {
  if (system.type !== 'system') throw new Error('hda: решение записывает только система');
  await withActor(system, (tx) => recordFoundTx(tx, runId, found));
}

/**
 * Вызовы модели для ответов справки с момента since (разбор модуля hdk, план MR2, пункт Г): всего и неудачных (сбой и
 * неверный ответ модели). Сигнал дежурным kb_answer_failing задачи ops.watch. Предел расходов (limited) не сбой:
 * это решение администратора. Только числа, без текстов вопросов.
 */
export async function kbAnswerRunsSince(system: SystemActor, since: Date): Promise<{ total: number; failed: number }> {
  if (system.type !== 'system') throw new Error('hda: журнал вызовов для сигнала читает только система');
  const [row] = await withActor(system, (tx) =>
    tx
      .select({
        total: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where ${aiRuns.outcome} in ('failed', 'invalid_response'))::int`,
      })
      .from(aiRuns)
      .where(and(inArray(aiRuns.purpose, [...AI_KB_PURPOSES]), gt(aiRuns.createdOn, since))),
  );
  return { total: row?.total ?? 0, failed: row?.failed ?? 0 };
}
