import 'server-only';
import { and, eq, gt, sql } from 'drizzle-orm';
import { type ClientActor, type StaffActor, withActor } from '@/db/with-actor';
import { threadDeliveryChangedSinceTx } from '@/modules/hdn/api/outbox';
import { ticketEvents, ticketMessages, tickets } from '../schema';
import { parseNumber } from '../util';

// Модуль hdt, слой api: обращение для потока событий (веха C0, ТЗ 19.15). Номер из адреса страницы, право проверяет
// база запросом от актора подписчика (RLS): чужое обращение не находится (C-I1). Повторяется раз в минуту, пока
// открыт поток.

export async function liveTicketId(actor: ClientActor | StaffActor, numberRaw: string): Promise<string | null> {
  const number = parseNumber(numberRaw);
  if (number === null) return null;
  const rows = await withActor(actor, (tx) => tx.select({ ticketId: tickets.ticketId }).from(tickets).where(eq(tickets.number, number)).limit(1));
  return rows[0]?.ticketId ?? null;
}

/** Обращение всё ещё видно актору: перепроверка подписки раз в минуту (C-T12). */
export async function liveTicketVisible(actor: ClientActor | StaffActor, ticketId: string): Promise<boolean> {
  const rows = await withActor(actor, (tx) => tx.select({ ticketId: tickets.ticketId }).from(tickets).where(eq(tickets.ticketId, ticketId)).limit(1));
  return rows.length > 0;
}

/**
 * Обращение изменилось после показа страницы (веха C0, проверка C0): новое сообщение или событие истории, видимые
 * актору, а у сотрудника ещё смена состояния доставки ответа в канал (поток шлёт её только сотрудникам). Изменение
 * между показом страницы и открытием потока иначе терялось бы. modified_on строки обращения не смотрится: его меняют и
 * служебные отметки сроков, страница перечитывалась бы сразу после каждого открытия.
 */
export async function liveChangedSince(actor: ClientActor | StaffActor, ticketId: string, since: Date | string): Promise<boolean> {
  // У показанной записи могут быть микросекунды. Если отбросить их в Date, поток немедленно
  // пришлёт сигнал о ней же. Граница сравнивается в PostgreSQL в исходной точности.
  const after = typeof since === 'string' ? sql`${since}::timestamptz` : since;
  return withActor(actor, async (tx) => {
    const message = await tx.select({ id: ticketMessages.messageId }).from(ticketMessages).where(and(eq(ticketMessages.ticketId, ticketId), gt(ticketMessages.createdOn, after))).limit(1);
    if (message.length > 0) return true;
    const event = await tx.select({ n: sql<number>`1` }).from(ticketEvents).where(and(eq(ticketEvents.ticketId, ticketId), gt(ticketEvents.createdOn, after))).limit(1);
    if (event.length > 0) return true;
    // Отметка "доставлено" без потока (предел потоков, прокси) иначе не появлялась бы (проверка 08.12.2026).
    return actor.type === 'staff' && (await threadDeliveryChangedSinceTx(tx, ticketId, new Date(since)));
  });
}
