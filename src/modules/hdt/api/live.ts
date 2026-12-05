import 'server-only';
import { eq } from 'drizzle-orm';
import { type ClientActor, type StaffActor, withActor } from '@/db/with-actor';
import { tickets } from '../schema';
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
