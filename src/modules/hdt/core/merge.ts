import 'server-only';
import { asc, eq, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { HdtError } from '../error';
import { replyRoles } from '@/modules/hdu/api/recipients';
import { canHandleLine, type Queue, type TicketStatus, type Visibility } from '../pref';
import { ticketEvents, tickets, ticketWatchers } from '../schema';
import { recordStatusAuditTx } from './status-change';
import { assertCanWrite } from './agent-actions';
import { refreshSla } from './sla';
import { notifyTicketTx } from './notify';
import { withActorForTicket } from './notice-identity';

// Модуль hdt, слой core: объединение дублей (FR-AG-07; план M3, задача 11, решение 4). Дубль закрывается из любого
// открытого статуса: единственное исключение из таблицы 7.2. Объединение только внутри одной организации и к конечному
// основному обращению. Клиент дубля видит событие "объединено"; номер основного страница покажет, только если основное
// ему видно, поэтому в событии дубля номера нет. В основном обращении событие внутреннее.

type Node = { ticketId: string; orgId: string; authorId: string; number: number; status: TicketStatus; mergedIntoId: string | null; visibility: Visibility; queue: Queue };

const MAX_CHAIN = 20;
/** Сколько раз объединение перечитывает цепочку, если её успели продлить между чтением и блокировкой. */
const MAX_ATTEMPTS = 3;

const NODE = {
  ticketId: tickets.ticketId,
  orgId: tickets.orgId,
  authorId: tickets.authorId,
  number: tickets.number,
  status: tickets.status,
  mergedIntoId: tickets.mergedIntoId,
  visibility: tickets.visibility,
  queue: tickets.queue,
};

/** Конечное основное обращение без блокировок (HDT1, М6): блокировки по цепочке шли не по порядку и давали дедлок. */
async function finalMainId(tx: Tx, intoNumber: number): Promise<string> {
  const [start] = await tx.select({ ticketId: tickets.ticketId, mergedIntoId: tickets.mergedIntoId }).from(tickets).where(eq(tickets.number, intoNumber)).limit(1);
  if (!start) throw new HdtError('not_found');
  let current = start;
  for (let step = 0; current.mergedIntoId && step < MAX_CHAIN; step++) {
    const [next] = await tx.select({ ticketId: tickets.ticketId, mergedIntoId: tickets.mergedIntoId }).from(tickets).where(eq(tickets.ticketId, current.mergedIntoId)).limit(1);
    if (!next) throw new HdtError('not_found');
    current = next;
  }
  if (current.mergedIntoId) throw new HdtError('merge_refused');
  return current.ticketId;
}

/** Дубль и конечное основное блокируются одним запросом в порядке ticket_id: встречные объединения не ждут друг друга по кругу. */
async function lockPair(tx: Tx, number: number, mainId: string): Promise<{ dup: Node | undefined; main: Node | undefined }> {
  const rows = await tx
    .select(NODE)
    .from(tickets)
    .where(or(eq(tickets.number, number), eq(tickets.ticketId, mainId)))
    .orderBy(asc(tickets.ticketId))
    .for('update');
  return { dup: rows.find((t) => t.number === number), main: rows.find((t) => t.ticketId === mainId) };
}

/**
 * Автор и подписчики дубля подписываются на основное (HDT1, Б9; решение 0553), если основное им видно: сотрудник
 * видит всё, клиент как в уведомлениях (автор основного, видимость "организация" или администратор клиента). Роли
 * клиентов берутся из снимка людей дубля, прочитанного до транзакции (withActorForTicket).
 */
async function carryWatchersTx(tx: Tx, dup: Node, main: Node): Promise<void> {
  const watchers = await tx.select({ userId: ticketWatchers.userId, source: ticketWatchers.source }).from(ticketWatchers).where(eq(ticketWatchers.ticketId, dup.ticketId));
  const staff = watchers.filter((w) => w.source === 'staff').map((w) => w.userId);
  const clients = [...new Set([dup.authorId, ...watchers.filter((w) => w.source !== 'staff').map((w) => w.userId)])];
  const roles = await replyRoles(clients, dup.orgId);
  const seeing = clients.filter((userId) => {
    const role = roles.get(userId);
    return role !== undefined && (userId === main.authorId || main.visibility === 'org' || role === 'client_admin');
  });
  const rows = [
    ...staff.map((userId) => ({ orgId: main.orgId, ticketId: main.ticketId, userId, source: 'staff' as const })),
    ...seeing.filter((userId) => userId !== main.authorId).map((userId) => ({ orgId: main.orgId, ticketId: main.ticketId, userId, source: 'manual' as const })),
  ];
  if (rows.length > 0) await tx.insert(ticketWatchers).values(rows).onConflictDoNothing();
}

/** Объединить дубль с основным. Возвращает номер конечного основного обращения. */
export async function mergeTx(actor: StaffActor, number: number, intoNumber: number): Promise<number> {
  assertCanWrite(actor);
  return withActorForTicket(actor, { number }, async (tx) => {
    let dup: Node | undefined;
    let main: Node | undefined;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      ({ dup, main } = await lockPair(tx, number, await finalMainId(tx, intoNumber)));
      // Основное успели влить в другое между чтением цепочки и блокировкой: цепочка читается заново.
      if (!main || !main.mergedIntoId) break;
    }
    if (!dup || !main) throw new HdtError('not_found');
    // Обе линии должна вести роль сотрудника (решение 0348): иначе триггер базы отказывал ошибкой 42501, а сотрудник
    // видел страницу ошибки (HDT2, Б23).
    if (!canHandleLine(actor.staffRole, dup.queue) || !canHandleLine(actor.staffRole, main.queue)) throw new HdtError('forbidden');
    if (main.mergedIntoId || main.ticketId === dup.ticketId || main.orgId !== dup.orgId) throw new HdtError('merge_refused');
    // "Неопознанные" - общая служебная организация разных гостей: сливаются только обращения одного гостя (план HDT1, Б3).
    if (dup.orgId === SERVICE_ORG_ID && main.authorId !== dup.authorId) throw new HdtError('merge_refused');
    if (dup.status === 'closed' || main.status === 'closed') throw new HdtError('transition_refused');
    await tx
      .update(tickets)
      .set({
        status: 'closed',
        closedOn: sql`now()`,
        resolvedOn: sql`coalesce(${tickets.resolvedOn}, now())`,
        resolutionType: 'duplicate',
        mergedIntoId: main.ticketId,
        snoozedUntil: null,
      })
      .where(eq(tickets.ticketId, dup.ticketId));
    // Смена статуса дубля в журнале, как любая смена статуса: отчёт по статусам из журнала полный (план HDT1).
    await recordStatusAuditTx(tx, dup, { from: dup.status, to: 'closed', by: { type: 'staff', id: actor.userId }, auditDetails: { reason: 'merged' } });
    await tx.insert(ticketEvents).values([
      { orgId: dup.orgId, ticketId: dup.ticketId, kind: 'merge', actorType: 'staff', actorId: actor.userId, payload: {} },
      { orgId: main.orgId, ticketId: main.ticketId, kind: 'merge', actorType: 'staff', actorId: actor.userId, payload: { from: dup.number }, isInternal: true },
    ]);
    await writeAudit(tx, { action: 'ticket.merged', objectType: 'ticket', objectId: dup.ticketId, orgId: dup.orgId, diff: { into: main.number } });
    await writeAudit(tx, { action: 'ticket.merged', objectType: 'ticket', objectId: main.ticketId, orgId: main.orgId, diff: { from: dup.number } });
    await carryWatchersTx(tx, dup, main);
    await refreshSla(tx, dup.ticketId, new Date());
    await notifyTicketTx(tx, { ticketId: dup.ticketId, kind: 'merged', actorUserId: actor.userId, mergedInto: main.number });
    return main.number;
  });
}
