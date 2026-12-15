import 'server-only';
import type { Tx } from '@/db/client';
import { emitEventTx, writeAudit } from '@/modules/hdc/api';
import { ticketEvents } from '../schema';

// Модуль hdt, слой core: запись смены статуса (HDT1, К1; решение 0554). Смена статуса пишет три вещи в одной
// транзакции: событие истории "status", запись журнала аудита ticket.status_changed (правило проекта) и событие
// предметной области status_changed для правил и AI-сотрудника. Раньше девять путей писали их каждый сам и
// расходились в мелочах; теперь путь только решает, что меняется, а записывает эта функция.
// Сотрудник через карточку и правило пишут через общие recordChange и record: там та же тройка для всех видов изменений.

export type StatusAuthor = { type: 'staff' | 'client'; id: string } | { type: 'system' | 'ai' };

export type StatusChange = {
  from: string;
  to: string;
  by: StatusAuthor;
  /** Подробности в событие истории и журнал: причина, источник, сообщение. */
  details?: Record<string, unknown>;
  /** Подробности только в журнал аудита: автозакрытие, причина слияния (событие клиента их не показывает). */
  auditDetails?: Record<string, unknown>;
  /** Событие истории только для сотрудников. */
  isInternal?: boolean;
  /** Событие для правил порождено правилом: правила на него не срабатывают (FR-AUTO-07). */
  byRule?: boolean;
  /** Событие status_changed путь пишет сам, после своих событий (ответ клиента: сначала client_replied). */
  emit?: boolean;
};

export async function recordStatusAuditTx(tx: Tx, ticket: { orgId: string; ticketId: string }, change: StatusChange): Promise<void> {
  const diff = { from: change.from, to: change.to, ...change.details };
  await tx.insert(ticketEvents).values({
    orgId: ticket.orgId,
    ticketId: ticket.ticketId,
    kind: 'status',
    actorType: change.by.type,
    ...('id' in change.by ? { actorId: change.by.id } : {}),
    payload: diff,
    ...(change.isInternal !== undefined ? { isInternal: change.isInternal } : {}),
  });
  await writeAudit(tx, { action: 'ticket.status_changed', objectType: 'ticket', objectId: ticket.ticketId, orgId: ticket.orgId, diff: { ...diff, ...change.auditDetails } });
  if (change.emit !== false)
    await emitEventTx(tx, { orgId: ticket.orgId, ticketId: ticket.ticketId, kind: 'status_changed', payload: { from: change.from, to: change.to }, byRule: change.byRule === true });
}
