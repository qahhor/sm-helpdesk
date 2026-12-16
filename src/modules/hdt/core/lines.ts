import 'server-only';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { emitEventTx, readSettings, readTimingSettingTx } from '@/modules/hdc/api';
import { readSlaConfig } from '@/modules/hdr/api';
import { HdtError } from '../error';
import { DEVELOPMENT_ROLES, PICKUP_SETTING, type Priority, SALES_SLA_SETTING, type Queue, TRANSFERABLE_STATUSES, type TransferReason } from '../pref';
import { lineTransfers, tickets } from '../schema';
import { addWorkingMinutes } from '../sla';
import { pickupMinutes } from '../util';
import { assertCanWrite, changeAssigneeTx, changeStatusTx, flushTicketTx, lockAgentTicket, recordChange, stageTicket } from './agent-actions';
import { calendarFor, salesMinutesOf } from './sla';

// Модуль hdt, слой core: передача между линиями (FR-LINE-03..07; план M3, задача 9). Передача и возврат одной
// транзакцией: очередь обращения, строка передачи, внутреннее событие "queue" с запиской, запись журнала.
// Сроки перед клиентом не пересчитываются (FR-LINE-05), кроме передачи в продажи и обратно: у продаж свой срок
// первого ответа (решение 0348).

export type TransferNote = { reason: TransferReason; checked: string; needed: string; checklist: string[] };

async function dbNowTx(tx: Tx): Promise<Date> {
  const result = await tx.execute<{ now: Date | string }>(sql`select now() as now`);
  return new Date(result.rows[0]?.now ?? Date.now());
}

/**
 * Настройки сроков "взять в работу" (HDT2, К18): срок второй линии по приоритету и срок продаж. Таблицу настроек под
 * RLS читают только система и администратор, поэтому для сотрудника их читает система до его транзакции
 * (lineSettings); фоновые правила идут под системой и читают в своей транзакции (lineSettingsTx).
 */
export type LineSettings = { pickup: unknown; sales: unknown };

export async function lineSettings(): Promise<LineSettings> {
  const values = await readSettings([PICKUP_SETTING, SALES_SLA_SETTING]);
  return { pickup: values.get(PICKUP_SETTING), sales: values.get(SALES_SLA_SETTING) };
}

export async function lineSettingsTx(tx: Tx): Promise<LineSettings> {
  return { pickup: await readTimingSettingTx(tx, PICKUP_SETTING), sales: await readTimingSettingTx(tx, SALES_SLA_SETTING) };
}

export type PickupInputs = { config: Awaited<ReturnType<typeof readSlaConfig>>; settings: LineSettings };

/** Настройки срока: чтение отдельно от расчёта, чтобы ошибку расчёта ловить без запросов к базе (HDT2, К15). */
async function pickupInputsTx(tx: Tx, settings: LineSettings): Promise<PickupInputs> {
  return { config: await readSlaConfig(tx), settings };
}

/** Срок второй линии по прочитанным настройкам (FR-LINE-06). Календарь без рабочего времени: исключение. */
export function pickupDueOf(inputs: PickupInputs, priority: Priority, since: Date): Date {
  const minutes = pickupMinutes(priority, inputs.settings.pickup, inputs.config.policies[priority].firstResponseMinutes);
  return addWorkingMinutes(since, minutes, calendarFor(inputs.config, priority));
}

/**
 * Срок "взять в работу" новой передачи на линию, один расчёт для всех путей (HDT2, К18): продажи по своему сроку
 * (решение 0348), вторая линия по приоритету от момента передачи, первая без срока.
 */
export async function transferPickupTx(tx: Tx, priority: Priority, to: Queue, settings: LineSettings): Promise<Date | null> {
  if (to === 'l1') return null;
  const now = await dbNowTx(tx);
  const inputs = await pickupInputsTx(tx, settings);
  if (to === 'sales') return addWorkingMinutes(now, salesMinutesOf(settings.sales), inputs.config.calendar);
  return pickupDueOf(inputs, priority, now);
}

/**
 * Передать на вторую линию (FR-LINE-03). Только с первой линии и из открытого статуса. Исполнитель снимается:
 * обращение ждёт вторую линию в её очереди. Срок "взять в работу" от момента передачи (FR-LINE-06).
 */
export async function transferToL2Tx(actor: StaffActor, number: number, note: TransferNote, settings: LineSettings): Promise<void> {
  assertCanWrite(actor);
  await withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    if (ticket.queue !== 'l1' || !TRANSFERABLE_STATUSES.includes(ticket.status)) throw new HdtError('transition_refused');
    // Срок "взять" одним расчётом для всех путей передачи (HDT2, К18): настройка читается в той же транзакции.
    const pickupDueOn = await transferPickupTx(tx, ticket.priority, 'l2', settings);
    stageTicket(ticket, { queue: 'l2' });
    if (ticket.assigneeId) await changeAssigneeTx(tx, actor, ticket, null, null);
    await flushTicketTx(tx, ticket);
    await tx.insert(lineTransfers).values({
      ticketId: ticket.ticketId,
      fromLine: 'l1',
      toLine: 'l2',
      reasonCode: note.reason,
      checked: note.checked,
      needed: note.needed,
      checklist: note.checklist,
      byUser: actor.userId,
      pickupDueOn,
    });
    await recordChange(tx, actor, ticket, {
      kind: 'queue',
      payload: { from: 'l1', to: 'l2', reason: note.reason, checked: note.checked, needed: note.needed, checklist: note.checklist },
      audit: 'ticket.line_transferred',
    });
    // Событие для AI-сотрудника (веха M8b, решение 26): только коды, текстов "что проверено" и "что требуется" нет.
    await emitEventTx(tx, { orgId: ticket.orgId, ticketId: ticket.ticketId, kind: 'line_transferred', payload: { from: 'l1', to: 'l2', reason: note.reason } });
    ticket.queue = 'l2';
  });
}

/** Кто последним передавал обращение с первой линии: ему оно вернётся. Читается до транзакции возврата, чтобы имя
 * сотрудника не запрашивалось второй транзакцией внутри первой (аудит 23.11.2026, находка A4). */
export async function lastL1SenderTx(actor: StaffActor, number: number): Promise<string | null> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ byUser: lineTransfers.byUser })
      .from(lineTransfers)
      .innerJoin(tickets, eq(tickets.ticketId, lineTransfers.ticketId))
      .where(and(eq(tickets.number, number), eq(lineTransfers.fromLine, 'l1'), isNotNull(lineTransfers.byUser)))
      .orderBy(desc(lineTransfers.createdOn))
      .limit(1),
  );
  return rows[0]?.byUser ?? null;
}

/**
 * Вернуть на первую линию с пояснением (FR-LINE-04): вторая линия, care и admin. Обращение приходит тому, кто
 * его передавал; "В разработке" снова "В работе", разработка это вторая линия (ТЗ 10.5, вычисление линии).
 */
export async function returnToL1Tx(
  actor: StaffActor,
  number: number,
  explanation: string,
  sender: { userId: string; name: string | null; eligible: boolean } | null,
  opts: { byRule?: boolean } = {},
): Promise<void> {
  if (!(DEVELOPMENT_ROLES as readonly string[]).includes(actor.staffRole)) throw new HdtError('forbidden');
  await withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    // Обращение продаж поддержке передаёт transferSalesTx (EXT1-5): без возврата "тому, кто передавал".
    if (ticket.queue === 'l1' || ticket.queue === 'sales' || ticket.status === 'resolved' || ticket.status === 'closed') throw new HdtError('transition_refused');
    const [last] = await tx
      .select({ byUser: lineTransfers.byUser })
      .from(lineTransfers)
      .where(and(eq(lineTransfers.ticketId, ticket.ticketId), eq(lineTransfers.fromLine, 'l1'), isNotNull(lineTransfers.byUser)))
      .orderBy(desc(lineTransfers.createdOn))
      .limit(1);
    const from = ticket.queue;
    stageTicket(ticket, { queue: 'l1' });
    await tx.insert(lineTransfers).values({ ticketId: ticket.ticketId, fromLine: from, toLine: 'l1', explanation, byUser: actor.userId });
    await recordChange(tx, actor, ticket, { kind: 'queue', payload: { from, to: 'l1', explanation }, audit: 'ticket.line_returned' });
    ticket.queue = 'l1';
    if (ticket.status === 'in_development') await changeStatusTx(tx, actor, ticket, 'in_progress', { byRule: opts.byRule });
    // Имя прочитано до транзакции. Если за это время обращение передавал кто-то другой, событие пишется без имени.
    // Передавший больше не ведёт первую линию или отсутствует (проверено до транзакции; HDT2, Б16): без исполнителя.
    // За время между чтением и транзакцией обращение передавал кто-то другой: тоже без исполнителя.
    const back = last && sender?.userId === last.byUser && sender.eligible ? last.byUser : null;
    if (last && back !== ticket.assigneeId) await changeAssigneeTx(tx, actor, ticket, back, back ? sender!.name : null);
    await flushTicketTx(tx, ticket);
  });
}

/**
 * Передать в продажи или вернуть поддержке на первую линию (EXT1-5, решение 0348), с пояснением. В продажи передаёт
 * поддержка из своей линии, срок "взять в работу" равен сроку первого ответа продаж; поддержке передают продажи,
 * Customer Care и администратор. Исполнитель снимается: обращение ждёт линию в её очереди. Событие для AI-сотрудника
 * не пишется: он разбирает передачи на вторую линию.
 */
export async function transferSalesTx(actor: StaffActor, number: number, to: 'sales' | 'l1', explanation: string, settings: LineSettings): Promise<void> {
  assertCanWrite(actor);
  await withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    const from = ticket.queue;
    if ((to === 'sales') === (from === 'sales') || !TRANSFERABLE_STATUSES.includes(ticket.status)) throw new HdtError('transition_refused');
    const pickupDueOn = await transferPickupTx(tx, ticket.priority, to, settings);
    stageTicket(ticket, { queue: to }, { sla: true });
    if (ticket.assigneeId) await changeAssigneeTx(tx, actor, ticket, null, null);
    await flushTicketTx(tx, ticket);
    await tx.insert(lineTransfers).values({ ticketId: ticket.ticketId, fromLine: from, toLine: to, explanation, byUser: actor.userId, pickupDueOn });
    await recordChange(tx, actor, ticket, { kind: 'queue', payload: { from, to, explanation }, audit: 'ticket.line_transferred' });
    ticket.queue = to;
  });
}
