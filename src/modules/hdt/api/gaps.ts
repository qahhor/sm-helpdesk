import 'server-only';
import { and, desc, gte, inArray, isNull } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { HdtError } from '../error';
import { SETTLED_STATUSES } from '../pref';
import { tickets } from '../schema';

// Модуль hdt, слой api: темы обращений для пробелов в знаниях (веха K4, задача 5; KB-26; решение 9 плана K4; решение
// 0235). Для ночной задачи kb.gaps модуля hdk, только системе. Отдаётся заголовок обращения, язык, модуль и время:
// организации, автора и текста обращения в ответе нет. Маску данных на заголовок ставит модуль hdk до записи темы.

export type TicketTopic = { ticketId: string; title: string; locale: string; moduleId: string | null; on: Date };

/** Обращений за один вызов: при большем числе берутся последние. */
export const GAP_TICKETS_MAX = 5000;
/** Итоги "решено" и "обходной путь": у остальных (дубль, не воспроизводится, так задумано, исправлено в версии) статьи не ждут. */
const SOLVED = ['solved', 'workaround'];

function requireSystem(system: SystemActor): void {
  if (system?.type !== 'system') throw new HdtError('forbidden');
}

/**
 * Обращения, решённые с момента since без статьи: итог "решено" или "обходной путь", решение не привязано, отметки
 * "ответ уже был в знаниях" нет, обращение не объединено с другим.
 */
export async function unsolvedTopics(system: SystemActor, since: Date): Promise<TicketTopic[]> {
  requireSystem(system);
  return withActor(system, (tx) =>
    tx
      .select({ ticketId: tickets.ticketId, title: tickets.title, locale: tickets.locale, moduleId: tickets.moduleId, on: tickets.resolvedOn })
      .from(tickets)
      .where(
        and(
          gte(tickets.resolvedOn, since),
          inArray(tickets.status, [...SETTLED_STATUSES]),
          inArray(tickets.resolutionType, SOLVED),
          isNull(tickets.solutionId),
          isNull(tickets.knowledgeArticleId),
          isNull(tickets.mergedIntoId),
        ),
      )
      .orderBy(desc(tickets.resolvedOn))
      .limit(GAP_TICKETS_MAX),
  ).then((rows) => rows.map((row) => ({ ...row, on: row.on! })));
}

/** Заголовок, язык и модуль обращений по идентификаторам (передачи помощника первой линии). */
export async function ticketTopics(system: SystemActor, ticketIds: readonly string[]): Promise<Map<string, { title: string; locale: string; moduleId: string | null }>> {
  requireSystem(system);
  const ids = [...new Set(ticketIds)].slice(0, GAP_TICKETS_MAX);
  if (ids.length === 0) return new Map();
  const rows = await withActor(system, (tx) => tx.select({ ticketId: tickets.ticketId, title: tickets.title, locale: tickets.locale, moduleId: tickets.moduleId }).from(tickets).where(inArray(tickets.ticketId, ids)));
  return new Map(rows.map(({ ticketId, ...rest }) => [ticketId, rest]));
}
