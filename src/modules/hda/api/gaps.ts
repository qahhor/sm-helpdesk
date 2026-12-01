import 'server-only';
import { and, desc, eq, gte, isNotNull, max } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { HdaError } from '../error';
import { aiRuns } from '../schema';

// Модуль hda, слой api: передачи помощника первой линии "нет решения" для пробелов в знаниях (веха K4, задача 5;
// KB-26; решение 9 плана K4; решение 0235). Для ночной задачи kb.gaps модуля hdk, только системе. Журнал вызовов
// текста не хранит: отдаётся обращение и время последней передачи, заголовок берёт модуль hdt.

/** Обращений за один вызов: при большем числе берутся последние. */
export const GAP_HANDOFFS_MAX = 5000;

/** Обращения, которые помощник передал сотруднику с причиной no_solution с момента since. Обращение считается один раз. */
export async function noSolutionHandoffs(system: SystemActor, since: Date): Promise<{ ticketId: string; on: Date }[]> {
  if (system?.type !== 'system') throw new HdaError('forbidden');
  const last = max(aiRuns.createdOn);
  const rows = await withActor(system, (tx) =>
    tx
      .select({ ticketId: aiRuns.ticketId, on: last })
      .from(aiRuns)
      .where(and(eq(aiRuns.purpose, 'first_line'), eq(aiRuns.decision, 'handoff'), eq(aiRuns.handoffReason, 'no_solution'), isNotNull(aiRuns.ticketId), gte(aiRuns.createdOn, since)))
      .groupBy(aiRuns.ticketId)
      .orderBy(desc(last))
      .limit(GAP_HANDOFFS_MAX),
  );
  return rows.flatMap((row) => (row.ticketId && row.on ? [{ ticketId: row.ticketId, on: row.on }] : []));
}
