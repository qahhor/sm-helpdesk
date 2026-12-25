import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { type AuditAction, emitEventTx, writeAudit } from '@/modules/hdc/api';
import { closeTriageByEditTx } from '@/modules/hda/api/triage';
import { HdtError } from '../error';
import { canBeAssignee, canHandleLine, canTransition, canWriteTickets, DEVELOPMENT_ROLES, type EventKind, isDevelopmentRole, type Priority, type Queue, type ResolutionType, type TicketStatus, type TicketType } from '../pref';
import { lineTransfers, ticketEvents, tickets } from '../schema';
import { staffRepliedPatch, staffRepliedTx } from './ai';
import { assertUnchangedTx } from './changes';
import { refreshSla, type TicketPatch } from './sla';
import { notifyTicketTx } from './notify';
import { chatPilot, guardContactTx, takeChatTx } from './contacts';
import { withActorForTicket } from './notice-identity';

// Модуль hdt, слой core: действия сотрудника с обращением (FR-AG-02, 04, 09, 13, FR-SLA-03, раздел 7.2;
// план M3, задача 7). Каждое действие одной транзакцией: строка обращения блокируется, меняется фиксированный
// набор колонок, пишутся событие истории и запись журнала аудита. Клиенту видно только событие статуса.

export type LockedTicket = {
  ticketId: string;
  orgId: string;
  number: number;
  status: TicketStatus;
  priority: Priority;
  type: TicketType;
  moduleId: string | null;
  assigneeId: string | null;
  queue: Queue;
  snoozedUntil: Date | null;
  snoozeReturnedOn: Date | null;
  mergedIntoId: string | null;
  /** Состояние помощника: публичный ответ сотрудника останавливает его тем же обновлением строки (HDA1, решение 0564). */
  aiState: string;
};

/** Роли, которые ведут обращения: product только читает (ТЗ 5.2, миграция 0021). */
export function assertCanWrite(actor: StaffActor): void {
  if (!canWriteTickets(actor.staffRole)) throw new HdtError('forbidden');
}

/**
 * Обращение по номеру с блокировкой строки. Нет такого: not_found. С актором проверяется линия (EXT1-5, решение 0348):
 * продажи ведут только обращения продаж, первая и вторая линия не ведут их (триггер hdt_tickets_staff_guard).
 */
export async function lockAgentTicket(tx: Tx, number: number, actor?: StaffActor): Promise<LockedTicket> {
  const [row] = await tx
    .select({
      ticketId: tickets.ticketId,
      orgId: tickets.orgId,
      number: tickets.number,
      status: tickets.status,
      priority: tickets.priority,
      type: tickets.type,
      moduleId: tickets.moduleId,
      assigneeId: tickets.assigneeId,
      queue: tickets.queue,
      snoozedUntil: tickets.snoozedUntil,
      snoozeReturnedOn: tickets.snoozeReturnedOn,
      mergedIntoId: tickets.mergedIntoId,
      aiState: tickets.aiState,
    })
    .from(tickets)
    .where(eq(tickets.number, number))
    .limit(1)
    .for('update');
  if (!row) throw new HdtError('not_found');
  if (actor && !canHandleLine(actor.staffRole, row.queue)) throw new HdtError('forbidden');
  return row;
}

/**
 * Изменения строки обращения, накопленные действием. Одно действие сотрудника меняет несколько полей по очереди
 * (первый ответ, исполнитель, статус), и раньше каждое поле писалось своим обновлением, а сроки ещё одним: четыре
 * версии строки на один ответ (аудит 23.11.2026, находка P8). Теперь поля копятся и пишутся один раз.
 */
const staged = new WeakMap<LockedTicket, { set: TicketPatch; sla: boolean }>();

/** Отложить изменение строки до записи в конце действия. sla: от этих полей зависят сроки (статус, приоритет). */
export function stageTicket(ticket: LockedTicket, set: TicketPatch, opts: { sla?: boolean } = {}): void {
  const pending = staged.get(ticket) ?? { set: {}, sla: false };
  staged.set(ticket, { set: { ...pending.set, ...set }, sla: pending.sla || opts.sla === true });
}

/**
 * Записать накопленное одним обновлением, вместе с пересчётом сроков, если менялись статус или приоритет.
 * Вызывается после записи событий действия и до чтений, которым нужна новая строка (уведомления, дежурные).
 * Нечего писать: обновления нет.
 */
export async function flushTicketTx(tx: Tx, ticket: LockedTicket): Promise<void> {
  const pending = staged.get(ticket);
  staged.delete(ticket);
  // Действие сотрудника снимает пометку "вернулось из отложенных" тем же обновлением (FR-AG-13).
  const set: TicketPatch = { ...(pending?.set ?? {}), ...(ticket.snoozeReturnedOn ? { snoozeReturnedOn: null } : {}) };
  if (Object.keys(set).length === 0) return;
  ticket.snoozeReturnedOn = null;
  if (pending?.sla) await refreshSla(tx, ticket.ticketId, new Date(), set);
  else await tx.update(tickets).set(set).where(eq(tickets.ticketId, ticket.ticketId));
}

/** Событие истории и запись журнала в транзакции действия. Видимо клиенту только событие статуса. */
export async function recordChange(
  tx: Tx,
  actor: StaffActor,
  ticket: LockedTicket,
  change: { kind: EventKind; payload: Record<string, unknown>; audit: AuditAction },
): Promise<void> {
  await tx.insert(ticketEvents).values({
    orgId: ticket.orgId,
    ticketId: ticket.ticketId,
    kind: change.kind,
    actorType: 'staff',
    actorId: actor.userId,
    payload: change.payload,
    isInternal: change.kind !== 'status',
  });
  await writeAudit(tx, { action: change.audit, objectType: 'ticket', objectId: ticket.ticketId, orgId: ticket.orgId, diff: change.payload });
}

/**
 * Сотрудник взялся за обращение (назначение человека, смена статуса, решение): помощник замолкает с причиной
 * staff_replied, как после публичного ответа (HDA2, Б6, решение 0568). Строка пишется в flushTicketTx тем же
 * обновлением, событие и журнал сразу. Правило автоматизации статусом помощника не останавливает.
 */
export async function stopAssistantByStaffTx(tx: Tx, actor: StaffActor, ticket: LockedTicket): Promise<void> {
  if (ticket.aiState !== 'active') return;
  stageTicket(ticket, staffRepliedPatch(new Date()));
  await staffRepliedTx(tx, { ticketId: ticket.ticketId, orgId: ticket.orgId, staffUserId: actor.userId });
  ticket.aiState = 'handed_off';
}

/** Переход статуса по таблице 7.2 с событием и аудитом. Строка и сроки пишутся в flushTicketTx. */
export async function changeStatusTx(
  tx: Tx,
  actor: StaffActor,
  ticket: LockedTicket,
  to: TicketStatus,
  opts: { resolution?: ResolutionType; version?: string; byRule?: boolean } = {},
): Promise<void> {
  // Объединённое закрыто навсегда (решение 4); закрывает сотрудник только решённое (решение 5).
  if (ticket.mergedIntoId) throw new HdtError('merged');
  if (!canTransition(ticket.status, to) || (to === 'closed' && ticket.status !== 'resolved')) throw new HdtError('transition_refused');
  if (to === 'in_development' && !(DEVELOPMENT_ROLES as readonly string[]).includes(actor.staffRole)) throw new HdtError('forbidden');
  if (to === 'resolved' && (!opts.resolution || (opts.resolution === 'fixed_in_version' && !opts.version))) throw new HdtError('resolution_required');
  stageTicket(
    ticket,
    {
      status: to,
      ...(to === 'resolved'
        ? { resolutionType: opts.resolution, resolvedVersion: opts.resolution === 'fixed_in_version' ? (opts.version ?? null) : null, resolvedOn: sql`now()` }
        : {}),
      ...(to === 'closed' ? { closedOn: sql`now()` } : {}),
    },
    { sla: true },
  );
  const payload: Record<string, unknown> = { from: ticket.status, to };
  if (to === 'resolved') payload.resolution = opts.resolution;
  await recordChange(tx, actor, ticket, { kind: 'status', payload, audit: 'ticket.status_changed' });
  // Событие для правил автоматизации в той же транзакции (FR-AUTO-02). Действие макроса помечает его как порождённое
  // правилом: правила на макрос не срабатывают (FR-AUTO-07).
  await emitEventTx(tx, { orgId: ticket.orgId, ticketId: ticket.ticketId, kind: 'status_changed', payload: { from: ticket.status, to }, byRule: opts.byRule === true });
  ticket.status = to;
  if (opts.byRule !== true) await stopAssistantByStaffTx(tx, actor, ticket);
}

/** Исполнитель с событием и аудитом. Тот же исполнитель: ничего не меняется. */
export async function changeAssigneeTx(tx: Tx, actor: StaffActor, ticket: LockedTicket, assigneeId: string | null, assigneeName: string | null): Promise<void> {
  if (ticket.assigneeId === assigneeId) return;
  stageTicket(ticket, { assigneeId });
  await recordChange(tx, actor, ticket, { kind: 'assignee', payload: { from: ticket.assigneeId, to: assigneeId, toName: assigneeName }, audit: 'ticket.assigned' });
  ticket.assigneeId = assigneeId;
  if (assigneeId) await stopAssistantByStaffTx(tx, actor, ticket);
  // Исполнитель узнаёт, что обращение теперь его; взял сам: уведомления нет (HDT2, часть Ж, вопрос 5).
  if (assigneeId && assigneeId !== actor.userId) await notifyTicketTx(tx, { ticketId: ticket.ticketId, kind: 'ticket_assigned', actorUserId: actor.userId, leads: [assigneeId] });
}

/**
 * Вторая линия взялась за обращение (FR-LINE-06): первое "Взять себе" или ответ сотрудника второй линии
 * отмечает открытую передачу на вторую линию. Повторное действие отметку не меняет.
 */
export async function markPickedUpTx(tx: Tx, actor: StaffActor, ticket: LockedTicket): Promise<void> {
  if (ticket.queue === 'l1') return;
  // Взяла роль, которая ведёт линию (EXT1-5: продажи, Customer Care и администратор; вторая линия: вторая линия).
  // Отмечается любая невзятая передача на эту линию, а не только с первой (HDT2, Б15): правило или вторая линия тоже
  // передают в продажи и Customer Care.
  // Отметку ставит сам взявший (триггер базы): при назначении руководителем это руководитель.
  if (!canBeAssignee(actor.staffRole, ticket.queue)) return;
  await tx
    .update(lineTransfers)
    .set({ pickedUpOn: sql`now()`, pickedUpBy: actor.userId })
    .where(and(eq(lineTransfers.ticketId, ticket.ticketId), eq(lineTransfers.toLine, ticket.queue), isNull(lineTransfers.pickedUpOn)));
}

/** "Взять себе" (FR-AG-02): исполнитель я, новое становится "В работе". Уже взял другой: already_taken. */
export async function takeTx(actor: StaffActor, number: number, myName: string): Promise<{ ticketId: string }> {
  assertCanWrite(actor);
  const pilot = await chatPilot(actor);
  return withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    // Обращение на второй линии берёт вторая линия (решение 0031, пункт 15): иначе она не смогла бы его взять.
    // Линию продаж берут роли, которые её ведут (EXT1-5): это проверил lockAgentTicket.
    if (ticket.queue !== 'l1' && ticket.queue !== 'sales' && !(DEVELOPMENT_ROLES as readonly string[]).includes(actor.staffRole)) throw new HdtError('forbidden');
    if (ticket.assigneeId && ticket.assigneeId !== actor.userId) throw new HdtError('already_taken', { holderId: ticket.assigneeId });
    await changeAssigneeTx(tx, actor, ticket, actor.userId, myName);
    if (ticket.status === 'new') await changeStatusTx(tx, actor, ticket, 'in_progress');
    await flushTicketTx(tx, ticket);
    if (!ticket.mergedIntoId && !['resolved', 'closed'].includes(ticket.status)) await takeChatTx(tx, actor, ticket, pilot);
    await markPickedUpTx(tx, actor, ticket);
    return { ticketId: ticket.ticketId };
  });
}

/**
 * Дубль закрыт навсегда (решение 0031): поля, исполнитель и отложение у него не меняются, работа идёт в основном
 * (HDT2, Б26). Заметку оставить можно, она идёт своим путём.
 */
function refuseMerged(ticket: LockedTicket): void {
  if (ticket.mergedIntoId) throw new HdtError('merged');
}

export async function assignTx(
  actor: StaffActor,
  number: number,
  assignee: { id: string; name: string; role: string } | null,
  seen?: Date,
): Promise<void> {
  assertCanWrite(actor);
  await withActor(actor, (tx) => assignInTransaction(tx, actor, number, assignee, seen));
}

/** Назначение при создании и в карточке проходит одни и те же проверки и пишет одну историю. */
export async function assignInTransaction(
  tx: Tx,
  actor: StaffActor,
  number: number,
  assignee: { id: string; name: string; role: string } | null,
  seen?: Date,
): Promise<void> {
  assertCanWrite(actor);
  const ticket = await lockAgentTicket(tx, number, actor);
  refuseMerged(ticket);
  // Обращение второй линии ведёт вторая линия (решение 0031, пункты 15 и 26): назначает, переназначает и снимает
  // исполнителя только она, и исполнитель только из неё. Иначе поле "Исполнитель" обходило бы запрет "Взять себе"
  // (разбор модуля hdt, план MR1, пункт А).
  if (ticket.queue !== 'l1' && ticket.queue !== 'sales' && !isDevelopmentRole(actor.staffRole)) throw new HdtError('forbidden');
  // Исполнитель только из ролей, которые ведут эту линию (EXT1-5): продажи не исполнители поддержки и наоборот.
  if (assignee && !canBeAssignee(assignee.role, ticket.queue)) throw new HdtError('invalid_input');
  await assertUnchangedTx(tx, ticket.ticketId, seen, actor.userId);
  await changeAssigneeTx(tx, actor, ticket, assignee?.id ?? null, assignee?.name ?? null);
  await flushTicketTx(tx, ticket);
  // Руководитель линии назначил исполнителя: передача взята (HDT2, Б15).
  if (assignee) await markPickedUpTx(tx, actor, ticket);
}

export async function setStatusTx(
  actor: StaffActor,
  number: number,
  to: TicketStatus,
  opts: { resolution?: ResolutionType; version?: string; seen?: Date; byRule?: boolean },
): Promise<void> {
  assertCanWrite(actor);
  const pilot = await chatPilot(actor);
  await withActorForTicket(actor, { number }, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    await assertUnchangedTx(tx, ticket.ticketId, opts.seen, actor.userId);
    if (to === 'resolved' || to === 'closed') await guardContactTx(tx, ticket, pilot);
    await changeStatusTx(tx, actor, ticket, to, opts);
    await flushTicketTx(tx, ticket);
    // Линия сменила статус переданного ей обращения: передача взята (HDT2, Б15).
    await markPickedUpTx(tx, actor, ticket);
    await notifyTicketTx(tx, { ticketId: ticket.ticketId, kind: to === 'resolved' ? 'resolved' : 'status', actorUserId: actor.userId, to });
  });
}

/**
 * Закрыть по просьбе клиента (аудит удобства, К2; решение 0317). Разрешённые переходы 7.2 по порядку, каждый своей
 * записью строки, событием и журналом: из "Нового" и "Ждём вашего ответа" через "В работе", затем "Решено" с итогом
 * "Вопрос снят клиентом", затем "Закрыто". Без просьбы клиента: transition_refused.
 */
export async function closeOnRequestTx(actor: StaffActor, number: number, seen?: Date): Promise<void> {
  assertCanWrite(actor);
  const pilot = await chatPilot(actor);
  await withActorForTicket(actor, { number }, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    await assertUnchangedTx(tx, ticket.ticketId, seen, actor.userId);
    if (ticket.mergedIntoId) throw new HdtError('merged');
    await guardContactTx(tx, ticket, pilot);
    const [request] = await tx.select({ on: tickets.closeRequestedOn }).from(tickets).where(eq(tickets.ticketId, ticket.ticketId));
    if (!request?.on) throw new HdtError('transition_refused');
    const before: Partial<Record<TicketStatus, TicketStatus[]>> = { new: ['in_progress'], waiting_customer: ['in_progress'], in_progress: [], in_development: [] };
    const lead = before[ticket.status];
    if (!lead) throw new HdtError('transition_refused');
    for (const step of [...lead, 'resolved', 'closed'] as TicketStatus[]) {
      await changeStatusTx(tx, actor, ticket, step, step === 'resolved' ? { resolution: 'withdrawn' } : {});
      // Каждый шаг отдельной записью: страж базы проверяет переход из прежнего статуса строки.
      await flushTicketTx(tx, ticket);
    }
    await notifyTicketTx(tx, { ticketId: ticket.ticketId, kind: 'status', actorUserId: actor.userId, to: 'closed' });
  });
}

/** Приоритет с причиной (FR-SLA-03): подтверждён, сроки пересчитаны от создания. Тот же приоритет: подтверждение. */
export async function setPriorityTx(actor: StaffActor, number: number, priority: Priority, reason: string, seen?: Date, opts: { byRule?: boolean } = {}): Promise<void> {
  assertCanWrite(actor);
  await withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    refuseMerged(ticket);
    await assertUnchangedTx(tx, ticket.ticketId, seen, actor.userId);
    // Причина нужна при смене приоритета (FR-SLA-03); подтверждение того же приоритета без неё (аудит 06.12.2026, Р-4).
    if (!reason && ticket.priority !== priority) throw new HdtError('reason_required');
    stageTicket(ticket, { priority, priorityConfirmed: true }, { sla: true });
    await recordChange(tx, actor, ticket, { kind: 'priority', payload: { from: ticket.priority, to: priority, reason }, audit: 'ticket.priority_changed' });
    // Тот же приоритет это подтверждение, а не изменение: события для правил нет. Причина в событие не идёт: это текст сотрудника.
    if (ticket.priority !== priority)
      await emitEventTx(tx, { orgId: ticket.orgId, ticketId: ticket.ticketId, kind: 'priority_changed', payload: { from: ticket.priority, to: priority }, byRule: opts.byRule === true });
    // Поднятие до P1 до первого ответа: дежурным одно сообщение (FR-SLA-07). Его ставит предустановленное правило по
    // событию priority_changed (план M8, задача 10).
    await flushTicketTx(tx, ticket);
  });
}

export async function setTypeTx(actor: StaffActor, number: number, type: TicketType, seen?: Date): Promise<void> {
  assertCanWrite(actor);
  await withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    refuseMerged(ticket);
    await assertUnchangedTx(tx, ticket.ticketId, seen, actor.userId);
    if (ticket.type === type) return;
    await tx.update(tickets).set({ type }).where(eq(tickets.ticketId, ticket.ticketId));
    await recordChange(tx, actor, ticket, { kind: 'type', payload: { from: ticket.type, to: type }, audit: 'ticket.type_changed' });
    // Предложение разбора этого поля закрыто решением сотрудника (HDA1, часть Г).
    await closeTriageByEditTx(tx, { ticketId: ticket.ticketId, field: 'type', value: type, userId: actor.userId });
  });
}

export async function setModuleTx(actor: StaffActor, number: number, moduleId: string | null, seen?: Date): Promise<void> {
  assertCanWrite(actor);
  await withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    refuseMerged(ticket);
    await assertUnchangedTx(tx, ticket.ticketId, seen, actor.userId);
    if (ticket.moduleId === moduleId) return;
    await tx.update(tickets).set({ moduleId }).where(eq(tickets.ticketId, ticket.ticketId));
    await recordChange(tx, actor, ticket, { kind: 'module', payload: { from: ticket.moduleId, to: moduleId }, audit: 'ticket.module_changed' });
    await closeTriageByEditTx(tx, { ticketId: ticket.ticketId, field: 'module', value: moduleId, userId: actor.userId });
  });
}

/** Отложить до момента (FR-AG-13): сроки не останавливаются. null снимает отложение. */
export async function snoozeTx(actor: StaffActor, number: number, until: Date | null, seen?: Date): Promise<void> {
  assertCanWrite(actor);
  await withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, number, actor);
    refuseMerged(ticket);
    await assertUnchangedTx(tx, ticket.ticketId, seen, actor.userId);
    await tx.update(tickets).set({ snoozedUntil: until, snoozeReturnedOn: null }).where(eq(tickets.ticketId, ticket.ticketId));
    await recordChange(tx, actor, ticket, { kind: 'snooze', payload: { until: until?.toISOString() ?? null }, audit: 'ticket.snoozed' });
  });
}
