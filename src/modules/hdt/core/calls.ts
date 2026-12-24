import 'server-only';
import { and, desc, eq, gte, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { wakeAutomation, writeAudit } from '@/modules/hdc/api';
import { notifyTx } from '@/modules/hdn/api/notifications';
import { wakeOutbox } from '@/modules/hdn/api/outbox';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { type Queue, SETTLED_STATUSES, type TicketStatus } from '../pref';
import { ticketEvents, ticketMessages, tickets } from '../schema';
import { withActorForAuthor } from './notice-identity';
import { refreshSla } from './sla';
import { createEmailTicketTx } from './tickets';

// Модуль hdt, слой core: звонки в обращениях (веха C6; ТЗ 19.11, CH-47, CH-48; план C6, решения 6 и 7; решение 0271).
// Модуль каналов (hdh) ведёт звонки АТС и передаёт сюда только то, что ложится в обращение: событие "звонок" или
// "пропущенный звонок" (внутреннее: клиент звонков в истории не видит), итог сотрудника внутренней заметкой и
// обращение "Пропущенный звонок" со сроком перезвона. Номер телефона в обращение не пишется.

/** Данные звонка в событии истории: направление, длительность разговора, внутренний номер. Без номера клиента. */
export type CallEventPayload = { direction: 'in' | 'out'; durationS: number | null; extension: string | null };
type CallTiming = { startedOn: Date; answeredOn: Date | null; requestedOn?: Date | null };

const CLOSED: TicketStatus[] = [...SETTLED_STATUSES];

/**
 * Связь пропущенного звонка с обращением со стороны модуля каналов. claim: звонок ещё без обращения (строка звонка
 * блокируется до конца транзакции); attach: записать обращение звонку. Обе части идут в транзакции, которая пишет
 * событие или создаёт обращение: параллельный разбор и повтор задачи после сбоя второго обращения не дают.
 */
export type MissedCallLink = { claim: (tx: Tx) => Promise<boolean>; attach: (tx: Tx, ticketId: string) => Promise<void> };

/**
 * Перезвон состоялся (CH-48, CH-51): исходящий звонок с разговором по обращению со сроком перезвона считается первым
 * ответом. Срок перезвона устроен как срок первого ответа, поэтому отметка ставится тем же пересчётом сроков, что и
 * у ответа сотрудника. Звонок без разговора (0 секунд) срок не закрывает.
 */
export async function callbackDoneTx(
  tx: Tx, ticketId: string, payload: Pick<CallEventPayload, 'direction' | 'durationS'>, evidence: CallTiming,
): Promise<void> {
  if (payload.direction !== 'out' || !payload.durationS || payload.durationS <= 0) return;
  const [t] = await tx.select({ callbackSlaOn: tickets.callbackSlaOn, firstRespondedOn: tickets.firstRespondedOn }).from(tickets).where(eq(tickets.ticketId, ticketId)).limit(1).for('update');
  if (!t || !t.callbackSlaOn || t.firstRespondedOn) return;
  const { startedOn, answeredOn } = evidence;
  // Для набора из обращения известен момент заказа. АТС может пересчитать начало
  // по длительности. Для ручной привязки время привязки использовать нельзя.
  if (!answeredOn || (evidence.requestedOn ?? startedOn) < t.callbackSlaOn ||
      answeredOn < t.callbackSlaOn || answeredOn < startedOn || answeredOn > new Date()) return;
  await refreshSla(tx, ticketId, new Date(), { firstRespondedOn: answeredOn });
}

/** Обращение по номеру для привязки звонка, под актором сотрудника. Не видно или объединено: null. */
export async function ticketForCallTx(tx: Tx, number: number): Promise<{ ticketId: string; orgId: string } | null> {
  const [row] = await tx.select({ ticketId: tickets.ticketId, orgId: tickets.orgId, mergedIntoId: tickets.mergedIntoId }).from(tickets).where(eq(tickets.number, number)).limit(1);
  return row && !row.mergedIntoId ? { ticketId: row.ticketId, orgId: row.orgId } : null;
}

/**
 * Звонок привязан к обращению (CH-47): событие "звонок" и итог сотрудника внутренней заметкой, запись в журнале
 * аудита. В транзакции сотрудника вместе с разбором звонка в модуле каналов.
 */
export async function addCallTx(tx: Tx, actor: StaffActor, input: CallTiming & { ticketId: string; orgId: string; payload: CallEventPayload; summary: string | null }): Promise<void> {
  await tx.insert(ticketEvents).values({ orgId: input.orgId, ticketId: input.ticketId, kind: 'call', actorType: 'staff', actorId: actor.userId, payload: input.payload, isInternal: true });
  if (input.summary) await tx.insert(ticketMessages).values({ orgId: input.orgId, ticketId: input.ticketId, authorId: actor.userId, authorType: 'staff', body: input.summary, isInternal: true, source: 'phone' });
  await writeAudit(tx, { action: 'ticket.call_added', objectType: 'ticket', objectId: input.ticketId, orgId: input.orgId, diff: { direction: input.payload.direction, durationS: input.payload.durationS } });
  await callbackDoneTx(tx, input.ticketId, input.payload, input);
}

/** Звонок из обращения завершился (CH-51): событие "звонок" от имени сотрудника, который звонил; привязка уже есть. */
export async function addOutgoingCall(actor: SystemActor, input: CallTiming & { ticketId: string; actorId: string | null; payload: CallEventPayload }): Promise<void> {
  await withActor(actor, async (tx) => {
    const [t] = await tx.select({ orgId: tickets.orgId }).from(tickets).where(eq(tickets.ticketId, input.ticketId)).limit(1);
    if (!t) return;
    await tx
      .insert(ticketEvents)
      .values({ orgId: t.orgId, ticketId: input.ticketId, kind: 'call', actorType: input.actorId ? 'staff' : 'system', actorId: input.actorId, payload: input.payload, isInternal: true });
    await callbackDoneTx(tx, input.ticketId, input.payload, input);
  });
}

/** Итог к звонку, который уже привязан к обращению (звонок из обращения, CH-47): внутренняя заметка сотрудника. */
export async function addCallSummaryTx(tx: Tx, actor: StaffActor, input: { ticketId: string; summary: string }): Promise<boolean> {
  const [t] = await tx.select({ orgId: tickets.orgId }).from(tickets).where(eq(tickets.ticketId, input.ticketId)).limit(1);
  if (!t) return false;
  await tx.insert(ticketMessages).values({ orgId: t.orgId, ticketId: input.ticketId, authorId: actor.userId, authorType: 'staff', body: input.summary, isInternal: true, source: 'phone' });
  return true;
}

/**
 * Открытое обращение клиента с активностью за последние часы (CH-48): пропущенный звонок ложится в него событием.
 * Самое свежее по изменению; личные и организации, где он автор. Нет: null.
 */
export async function activeTicketOfAuthor(actor: SystemActor, input: { authorId: string; orgId: string; since: Date }): Promise<{ ticketId: string; number: number } | null> {
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ ticketId: tickets.ticketId, number: tickets.number })
      .from(tickets)
      .where(and(eq(tickets.authorId, input.authorId), eq(tickets.orgId, input.orgId), notInArray(tickets.status, CLOSED), isNull(tickets.mergedIntoId), gte(tickets.modifiedOn, input.since)))
      .orderBy(desc(tickets.modifiedOn))
      .limit(1),
  );
  return row ?? null;
}

/**
 * Пропущенный звонок в существующее обращение (CH-48): событие и уведомление исполнителю. Обращение закрыто или
 * объединено: null (тогда модуль каналов создаёт новое). Звонок уже с обращением (link.claim): тоже null.
 */
export async function addMissedCall(actor: SystemActor, input: { ticketId: string; payload: CallEventPayload; link?: MissedCallLink }): Promise<{ number: number } | null> {
  const done = await withActor(actor, async (tx) => {
    // Звонок уже получил обращение (параллельный разбор, повтор задачи): второго события и уведомления нет.
    // Блокировки всегда в порядке "звонок, затем обращение", как у разбора звонка сотрудником.
    if (input.link && !(await input.link.claim(tx))) return null;
    const [t] = await tx
      .select({ orgId: tickets.orgId, number: tickets.number, status: tickets.status, assigneeId: tickets.assigneeId, mergedIntoId: tickets.mergedIntoId })
      .from(tickets)
      .where(eq(tickets.ticketId, input.ticketId))
      .limit(1)
      .for('update');
    if (!t || t.mergedIntoId || CLOSED.includes(t.status)) return null;
    await input.link?.attach(tx, input.ticketId);
    await tx.insert(ticketEvents).values({ orgId: t.orgId, ticketId: input.ticketId, kind: 'missed_call', actorType: 'system', actorId: null, payload: input.payload, isInternal: true });
    if (t.assigneeId) await notifyTx(tx, { userId: t.assigneeId, kind: 'missed_call', ticketId: input.ticketId, orgId: t.orgId, payload: { number: t.number } });
    return { number: t.number };
  });
  if (done) await wakeAutomation();
  return done;
}

/**
 * Обращение "Пропущенный звонок" (CH-48, ТЗ 19.11, 19.18): тип "вопрос", источник "телефон", личное. Опознанный по
 * номеру клиент: в его организации с пометкой "отправитель не подтверждён" (C-T4); неизвестный номер: гость в
 * "Неопознанных". Срок первого ответа - перезвон за 30 рабочих минут от звонка. AI-помощник не отвечает: писать
 * клиенту по существу не о чем, ему нужно перезвонить.
 */
export async function newMissedCallTicket(
  actor: SystemActor,
  input: { orgId: string; authorId: string; unconfirmed: boolean; locale: 'ru' | 'uz' | 'en'; title: string; body: string; at: Date; payload: CallEventPayload; link?: MissedCallLink; queue?: Queue },
): Promise<{ ticketId: string; number: number } | null> {
  const created = await withActorForAuthor(actor, { orgId: input.orgId, userId: input.authorId }, async (tx) => {
    // Звонок уже получил обращение (параллельный разбор, повтор задачи): второе не создаётся.
    if (input.link && !(await input.link.claim(tx))) return null;
    const ticket = await createEmailTicketTx(tx, {
      orgId: input.orgId,
      authorId: input.authorId,
      title: input.title,
      body: input.body,
      locale: input.locale,
      visibility: 'private',
      senderUnconfirmed: input.unconfirmed && input.orgId !== SERVICE_ORG_ID,
      source: 'phone',
      // Очередь из профиля АТС (план EXT1-3); без профиля первая линия.
      ...(input.queue ? { queue: input.queue } : {}),
    });
    await tx.insert(ticketEvents).values({ orgId: input.orgId, ticketId: ticket.ticketId, kind: 'missed_call', actorType: 'system', actorId: null, payload: input.payload, isInternal: true });
    await refreshSla(tx, ticket.ticketId, new Date(), { callbackSlaOn: input.at });
    await input.link?.attach(tx, ticket.ticketId);
    return ticket;
  });
  if (!created) return null;
  await wakeOutbox();
  await wakeAutomation();
  return created;
}

/** Открытые обращения клиента для карточки звонка (CH-46), под актором сотрудника: не больше пяти свежих. */
export async function openTicketsOfUser(actor: StaffActor, userId: string): Promise<{ number: number; title: string; status: TicketStatus }[]> {
  return withActor(actor, (tx) =>
    tx
      .select({ number: tickets.number, title: tickets.title, status: tickets.status })
      .from(tickets)
      .where(and(eq(tickets.authorId, userId), notInArray(tickets.status, CLOSED), isNull(tickets.mergedIntoId)))
      .orderBy(desc(tickets.modifiedOn))
      .limit(5),
  );
}

/** Проекция для журнала АТС под актором сотрудника. Срок и первый ответ принадлежат обращению. */
export function callJournalTicketsTx(tx: Tx) {
  return tx.select({
    ticketId: tickets.ticketId, number: tickets.number, dueOn: tickets.firstResponseDueOn,
    waiting: sql<boolean>`${tickets.callbackSlaOn} is not null and ${tickets.firstRespondedOn} is null
      and ${tickets.mergedIntoId} is null and ${tickets.closedOn} is null and ${tickets.resolvedOn} is null`.as('waiting_callback'),
    responded: sql<boolean>`${tickets.callbackSlaOn} is not null and ${tickets.firstRespondedOn} is not null`.as('callback_responded'),
  }).from(tickets).as('call_ticket');
}

/** Доступная сотруднику тема перед подтверждением привязки. Запись проверит обращение повторно. */
export async function callTarget(actor: StaffActor, number: number) {
  const [row] = await withActor(actor, (tx) =>
    tx.select({ number: tickets.number, title: tickets.title }).from(tickets)
      .where(and(eq(tickets.number, number), isNull(tickets.mergedIntoId))).limit(1),
  );
  return row ?? null;
}

/** Номера обращений по идентификаторам для раздела "Звонки", под актором сотрудника. */
export async function ticketNumbers(actor: StaffActor, ticketIds: string[]): Promise<Map<string, number>> {
  if (ticketIds.length === 0) return new Map();
  const rows = await withActor(actor, (tx) => tx.select({ ticketId: tickets.ticketId, number: tickets.number }).from(tickets).where(inArray(tickets.ticketId, ticketIds)));
  return new Map(rows.map((r) => [r.ticketId, r.number]));
}

/** Автор и организация обращения для звонка из обращения (CH-51), под актором сотрудника. */
export async function ticketForOutgoingCall(actor: StaffActor, number: number): Promise<{ ticketId: string; orgId: string; authorId: string } | null> {
  const [row] = await withActor(actor, (tx) =>
    tx.select({ ticketId: tickets.ticketId, orgId: tickets.orgId, authorId: tickets.authorId, mergedIntoId: tickets.mergedIntoId }).from(tickets).where(eq(tickets.number, number)).limit(1),
  );
  return row && !row.mergedIntoId ? { ticketId: row.ticketId, orgId: row.orgId, authorId: row.authorId } : null;
}
