import 'server-only';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { StaffActor, SystemActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { type Queue, TICKET_STATUSES } from '../pref';
import { ticketEvents, tickets } from '../schema';
import { notifyClientChatTx } from './mode';

// Модуль hdt, слой core: снятие сотрудника с открытых обращений после блокировки или смены роли (HDT2, Б22; решение
// 0678). Обращение остаётся в своей очереди и статусе, исполнителя нет: его увидит вся линия.

const OPEN = TICKET_STATUSES.filter((status) => status !== 'resolved' && status !== 'closed');
/** Обращений за одну транзакцию: остальные берёт следующий вызов. */
export const RELEASE_BATCH = 200;

export type ReleaseReason = 'staff_blocked' | 'staff_role';

const assignedTo = (userIds: readonly string[], queues: readonly Queue[]) =>
  and(inArray(tickets.assigneeId, [...userIds]), inArray(tickets.status, OPEN), inArray(tickets.queue, [...queues]), isNull(tickets.mergedIntoId));

/** Сколько открытых обращений этих очередей у сотрудника. */
export async function countAssignedTx(tx: Tx, userId: string, queues: readonly Queue[]): Promise<number> {
  if (queues.length === 0) return 0;
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(tickets).where(assignedTo([userId], queues));
  return row?.n ?? 0;
}

/** Снимает исполнителя с пачки обращений: событие истории и журнал в той же транзакции. live: среди них был живой чат. */
export async function releaseAssignedTx(
  tx: Tx,
  actor: StaffActor | SystemActor,
  input: { userIds: readonly string[]; queues: readonly Queue[]; reason: ReleaseReason },
): Promise<{ released: number; live: boolean }> {
  if (input.userIds.length === 0 || input.queues.length === 0) return { released: 0, live: false };
  const rows = await tx
    .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, assigneeId: tickets.assigneeId, mode: tickets.mode })
    .from(tickets)
    .where(assignedTo(input.userIds, input.queues))
    .orderBy(asc(tickets.ticketId))
    .limit(RELEASE_BATCH)
    .for('update');
  for (const row of rows) {
    const payload = { from: row.assigneeId, to: null, toName: null, reason: input.reason };
    await tx.update(tickets).set({ assigneeId: null }).where(eq(tickets.ticketId, row.ticketId));
    await tx.insert(ticketEvents).values({
      orgId: row.orgId,
      ticketId: row.ticketId,
      kind: 'assignee',
      actorType: actor.type,
      ...(actor.type === 'staff' ? { actorId: actor.userId } : {}),
      payload,
      isInternal: true,
    });
    await writeAudit(tx, { action: 'ticket.assigned', objectType: 'ticket', objectId: row.ticketId, orgId: row.orgId, diff: payload });
    if (row.mode === 'live') await notifyClientChatTx(tx, row.ticketId);
  }
  return { released: rows.length, live: rows.some((row) => row.mode === 'live') };
}
