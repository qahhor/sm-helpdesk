import 'server-only';
import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import { type StaffActor, withActor } from '@/db/with-actor';
import type { Tx } from '@/db/client';
import type { StaffContext } from '@/modules/hdc/api';
import { HdtError } from '../error';
import { type TicketSource, type TicketStatus } from '../pref';
import { tickets } from '../schema';

// Модуль hdt, слой api: обращения для карточки клиента и вкладки "Все каналы" у сотрудника (веха C7, CH-07, CH-52;
// план C7, решения 10-12). Узкий файл для модуля каналов (hdh). Запросы идут под актором сотрудника, как очередь:
// видимость обращений та же, её задаёт политика базы, своих правил здесь нет. Канал своей копии обращений не
// заводит (CH-10): читается общая таблица. Данные не кешируются.

/** Сколько последних обращений показывает карточка (план C7, решения 10 и 11). Меняется здесь. */
export const HISTORY_TICKETS = 20;
/** За сколько дней считаются обращения по источникам во вкладке "Все каналы". */
export const HISTORY_SOURCE_DAYS = 90;

export type HistoryTicket = {
  number: number;
  title: string;
  status: TicketStatus;
  source: TicketSource;
  createdOn: Date;
  orgId: string;
  authorId: string;
};

function requireHuman(ctx: StaffContext): StaffActor {
  const role: string | undefined = ctx?.actor?.type === 'staff' ? ctx.actor.staffRole : undefined;
  if (!role || role === 'agent_bot') throw new HdtError('forbidden');
  return ctx.actor;
}

const columns = {
  number: tickets.number,
  title: tickets.title,
  status: tickets.status,
  source: tickets.source,
  createdOn: tickets.createdOn,
  orgId: tickets.orgId,
  authorId: tickets.authorId,
};

const personInput = z.object({ userId: z.uuid(), orgIds: z.array(z.uuid()).max(5).nullable() }).strict();

/**
 * Последние обращения человека: он автор или участник (подписчик). orgIds ограничивает организациями карточки; null
 * у гостя "Неопознанных": его обращение могло уже перейти в организацию клиента привязкой.
 */
export async function ticketsOfPerson(ctx: StaffContext, input: unknown): Promise<{ rows: HistoryTicket[]; hasMore: boolean }> {
  const actor = requireHuman(ctx);
  const parsed = personInput.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const { userId, orgIds } = parsed.data;
  if (orgIds && orgIds.length === 0) return { rows: [], hasMore: false };
  const rows = await withActor(actor, (tx) =>
    tx
      .select(columns)
      .from(tickets)
      .where(
        and(
          // Два поиска по индексам (автор, подписчик) и объединение, а не "или" по всей таблице обращений.
          sql`${tickets.ticketId} in (select t.ticket_id from hdt_tickets t where t.author_id = ${userId}::uuid
              union select w.ticket_id from hdt_ticket_watchers w where w.user_id = ${userId}::uuid)`,
          orgIds ? inArray(tickets.orgId, orgIds) : undefined,
        ),
      )
      .orderBy(desc(tickets.createdOn), desc(tickets.ticketId))
      .limit(HISTORY_TICKETS + 1),
  );
  return { rows: rows.slice(0, HISTORY_TICKETS), hasMore: rows.length > HISTORY_TICKETS };
}

/** Карточка организации не выводит номера обращений, перепривязанных к другому клиенту. */
export async function historyTicketNumbers(ctx: StaffContext, raw: unknown) {
  const actor = requireHuman(ctx);
  const { orgId, ids } = z.strictObject({ orgId: z.uuid(), ids: z.array(z.uuid()).max(21) }).parse(raw);
  if (!ids.length) return new Map<string, number>();
  const rows = await withActor(actor, (tx) => tx.select({ id: tickets.ticketId, number: tickets.number })
    .from(tickets).where(and(eq(tickets.orgId, orgId), inArray(tickets.ticketId, ids))));
  return new Map(rows.map((row) => [row.id, row.number]));
}

/** Последние обращения организации, всех её участников. */
export async function ticketsOfOrg(ctx: StaffContext, orgId: unknown, before?: { at: Date; number: number | null }): Promise<{ rows: HistoryTicket[]; hasMore: boolean }> {
  const actor = requireHuman(ctx);
  const org = z.uuid().safeParse(orgId);
  if (!org.success) throw new HdtError('invalid_input');
  const rows = await withActor(actor, (tx) =>
    tx
      .select(columns)
      .from(tickets)
      .where(and(eq(tickets.orgId, org.data), before && sql`
        (date_trunc('milliseconds', ${tickets.createdOn}), ${tickets.number}) <
        (${before.at.toISOString()}::timestamptz, ${before.number ?? 0}::bigint)`))
      .orderBy(desc(sql`date_trunc('milliseconds', ${tickets.createdOn})`), desc(tickets.number))
      .limit(HISTORY_TICKETS + 1),
  );
  return { rows: rows.slice(0, HISTORY_TICKETS), hasMore: rows.length > HISTORY_TICKETS };
}

/** Обращения организации по источникам за 90 дней, частые первыми. Источники без обращений не возвращаются. */
export async function ticketSourcesOfOrg(ctx: StaffContext, orgId: unknown, now: Date = new Date()): Promise<{ source: TicketSource; count: number }[]> {
  const actor = requireHuman(ctx);
  const org = z.uuid().safeParse(orgId);
  if (!org.success) throw new HdtError('invalid_input');
  return withActor(actor, (tx) => ticketSourcesInTx(tx, org.data, now));
}

export async function ticketSourcesInTx(tx: Tx, orgId: string, now: Date) {
  const since = new Date(now.getTime() - HISTORY_SOURCE_DAYS * 86_400_000);
  const rows = await tx
    .select({ source: tickets.source, count: sql<number>`count(*)::int` })
    .from(tickets)
    .where(and(eq(tickets.orgId, orgId), gte(tickets.createdOn, since), lt(tickets.createdOn, now)))
    .groupBy(tickets.source);
  return rows.sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}
