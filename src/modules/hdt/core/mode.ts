import 'server-only';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { writeAudit } from '@/modules/hdc/api';
import type { AuthorType, TicketMode } from '../pref';
import { ticketEvents, tickets } from '../schema';

// Модуль hdt, слой core: смена режима обращения (веха C3, ТЗ 19.9, CH-36, CH-40; план C3, решение 1; решение 0268).
// Режим меняет только код: сообщение в чат переводит обращение в live, задача молчания возвращает в async. Строка
// обращения, внутреннее событие истории mode и запись журнала аудита пишутся в одной транзакции вызывающего.

/**
 * Сигнал клиенту в чате (проверка 07.12.2026): триггер потока (миграция 0263) шлёт смену исполнителя и режима только
 * сотрудникам, а полоса чата клиента показывает "сотрудник в чате" и режим и перечитывает их только по сигналу.
 * Сигнал без данных, в транзакции изменения (уходит при фиксации): клиент узнаёт то же, что уже отдаёт ему состояние
 * чата (назначен или нет, режим), имени сотрудника нет.
 */
export async function notifyClientChatTx(tx: Tx, ticketId: string): Promise<void> {
  await tx.execute(sql`select pg_notify('hub_tickets', 't:' || ${ticketId}::uuid::text || ':a')`);
}

export type ModeActor = { type: Extract<AuthorType, 'client' | 'system'>; userId: string | null };

/** Меняет режим, если он другой. Строка обращения должна быть заблокирована вызывающим. true: режим сменился. */
export async function setModeTx(tx: Tx, ticket: { ticketId: string; orgId: string; mode: TicketMode }, to: TicketMode, actor: ModeActor): Promise<boolean> {
  if (ticket.mode === to) return false;
  await tx.update(tickets).set({ mode: to, modeChangedOn: sql`now()` }).where(eq(tickets.ticketId, ticket.ticketId));
  const diff = { from: ticket.mode, to };
  await tx.insert(ticketEvents).values({ orgId: ticket.orgId, ticketId: ticket.ticketId, kind: 'mode', actorType: actor.type, actorId: actor.userId, payload: diff, isInternal: true });
  await writeAudit(tx, { action: 'ticket.mode_changed', objectType: 'ticket', objectId: ticket.ticketId, orgId: ticket.orgId, diff });
  await notifyClientChatTx(tx, ticket.ticketId);
  ticket.mode = to;
  return true;
}
