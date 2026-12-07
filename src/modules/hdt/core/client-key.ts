import 'server-only';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { ticketMessages, tickets } from '../schema';

// Модуль hdt, слой core: ключ сообщения клиента (веха C7, поток Д; решение 0277). Устройство клиента повторяет
// отправку с тем же ключом, пока сервер не ответит; уже записанное сообщение или созданное им обращение находится
// по паре "автор, ключ" (частичные уникальные индексы hdt_tickets_u3 и hdt_ticket_messages_u3, миграция 0288).
// Автор берётся из актора или из сессии посетителя, не из запроса: чужой ключ ничего не находит.

export type KeyedSend = { ticketId: string; number: number; messageId: string | null };

/** Отправленное раньше с этим ключом: сообщение в обращении или первое сообщение, создавшее обращение. Нет: null. */
export async function sentWithKeyTx(tx: Tx, authorId: string, clientKey: string): Promise<KeyedSend | null> {
  const [message] = await tx
    .select({ ticketId: ticketMessages.ticketId, number: tickets.number, messageId: ticketMessages.messageId })
    .from(ticketMessages)
    .innerJoin(tickets, eq(tickets.ticketId, ticketMessages.ticketId))
    .where(and(eq(ticketMessages.authorId, authorId), eq(ticketMessages.clientKey, clientKey)))
    .limit(1);
  if (message) return message;
  const [ticket] = await tx
    .select({ ticketId: tickets.ticketId, number: tickets.number })
    .from(tickets)
    .where(and(eq(tickets.authorId, authorId), eq(tickets.clientKey, clientKey)))
    .limit(1);
  return ticket ? { ...ticket, messageId: null } : null;
}

/** Отказ уникальности ключа клиента: одновременная попытка с тем же ключом успела записать первой. */
export function isClientKeyConflict(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; current && depth < 4; depth++) {
    const e = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (e.code === '23505' && (e.constraint === 'hdt_ticket_messages_u3' || e.constraint === 'hdt_tickets_u3')) return true;
    current = e.cause;
  }
  return false;
}
