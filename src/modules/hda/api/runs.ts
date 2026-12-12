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

/** Срок хранения журнала вызовов AI, месяцев (решение 0334). Тот же срок стоит в политике базы (миграция 0310). */
export const AI_RUNS_RETENTION_MONTHS = 13;

/**
 * Ночная очистка журнала вызовов AI (план DB1, задача DB1-6; решение 0334): вызовы старше срока, пачками, чтобы не
 * держать долгую блокировку. Вызов, отмеченный неверным и ещё не разобранный, остаётся до разбора. Более свежий вызов
 * не удалит и ошибочный вызов: его не пускает политика базы. Предложения разбора удаляются вместе с вызовом (решение 0360).
 * Возвращает число удалённых вызовов.
 */
export async function cleanupAiRuns(system: SystemActor, now: Date = new Date()): Promise<number> {
  if (system?.type !== 'system') throw new Error('hda: журнал вызовов чистит только система');
  const before = new Date(now);
  before.setUTCMonth(before.getUTCMonth() - AI_RUNS_RETENTION_MONTHS);
  let total = 0;
  for (let batch = 0; batch < 100; batch++) {
    // Предложения разбора ссылаются на вызов: удаляются в той же транзакции до вызова (план MR3, задача А; решение 0360).
    const count = await withActor(system, async (tx) => {
      const batch = await tx.execute<{ run_id: string }>(sql`select run_id from hda_runs
         where created_on < ${before.toISOString()}::timestamptz and (flagged_by is null or review_result is not null)
         limit 5000`);
      const ids = batch.rows.map((r) => r.run_id);
      if (ids.length === 0) return 0;
      const list = sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      );
      await tx.execute(sql`delete from hda_triage_suggestions where run_id in (${list})`);
      const removed = await tx.execute(sql`delete from hda_runs where run_id in (${list})`);
      return removed.rowCount ?? 0;
    });
    total += count;
    if (count < 5000) break;
  }
  return total;
}
