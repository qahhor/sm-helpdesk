import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gte, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import * as z from 'zod';
import { type StaffActor, withActor } from '@/db/with-actor';
import type { Tx } from '@/db/client';
import { searchText } from '@/db/search';
import { env } from '@/env';
import type { StaffContext } from '@/modules/hdc/api';
import { getOrganization, memberForStaff, namesOf } from '@/modules/hdu/api';
import { guestSenders, SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { HUMAN_STAFF_ROLES } from '@/modules/hdu/pref';
import { logStaffTicketAccessTx } from '../core/agent-ticket';
import { HdtError } from '../error';
import { TICKET_SOURCES, TICKET_STATUSES, type TicketSource, type TicketStatus } from '../pref';
import { replyDrafts, ticketMessages, ticketReads, tickets } from '../schema';
import { parseSearch } from '../util';

// Модуль hdt, слой api: обращения для карточки клиента и вкладки "Все каналы" у сотрудника (веха C7, CH-07, CH-52;
// план C7, решения 10-12). Узкий файл для модуля каналов (hdh). Запросы идут под актором сотрудника, как очередь:
// видимость обращений та же, её задаёт политика базы, своих правил здесь нет. Канал своей копии обращений не
// заводит (CH-10): читается общая таблица. Данные не кешируются.

/** Размер страницы истории в карточке (план C7, решения 10 и 11, SRCH1). */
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
  if (!role || !(HUMAN_STAFF_ROLES as readonly string[]).includes(role)) throw new HdtError('forbidden');
  return ctx.actor;
}

const summary = {
  number: tickets.number,
  title: tickets.title,
  status: tickets.status,
  source: tickets.source,
  createdOn: tickets.createdOn,
};

const columns = {
  ...summary,
  orgId: tickets.orgId,
  authorId: tickets.authorId,
};

const personInput = z.object({ userId: z.uuid(), orgIds: z.array(z.uuid()).max(5).nullable() }).strict();

// В браузере хранятся только номера. Заголовок и наличие своего черновика читаем заново под правами сотрудника.
export async function workTickets(ctx: StaffContext, input: unknown) {
  const actor = requireHuman(ctx);
  const ids = z.array(z.int().positive()).max(30).safeParse(input);
  if (!ids.success) throw new HdtError('invalid_input');
  return withActor(actor, async (tx) => {
    const selection = {
      number: tickets.number,
      title: tickets.title,
      draft: sql<boolean>`${replyDrafts.ticketId} is not null`,
      fresh: sql<boolean>`coalesce(${tickets.lastClientMessageOn} > ${ticketReads.seenOn}, false)`,
    };
    const draft = and(eq(replyDrafts.ticketId, tickets.ticketId), eq(replyDrafts.userId, actor.userId));
    const seen = and(eq(ticketReads.ticketId, tickets.ticketId), eq(ticketReads.userId, actor.userId));
    const open = ids.data.length ? await tx.select(selection).from(tickets)
      .leftJoin(replyDrafts, draft).leftJoin(ticketReads, seen)
      .where(inArray(tickets.number, ids.data)) : [];
    const drafts = await tx.select(selection).from(tickets)
      .innerJoin(replyDrafts, draft).leftJoin(ticketReads, seen)
      .orderBy(desc(replyDrafts.modifiedOn), desc(tickets.number)).limit(51);
    open.sort((a, b) => ids.data.indexOf(a.number) - ids.data.indexOf(b.number));
    return { open, drafts: drafts.slice(0, 50), more: drafts.length > 50 };
  });
}

export const OTHER_TICKETS = 5;
const PUBLIC_MESSAGES = 6;
const historyInput = z.strictObject({ number: z.int().positive(), selected: z.int().positive().optional() });
const origin = alias(tickets, 'origin');

/** Короткая история в диалоге (ZC1). Номера приходят из браузера, а личность и организация только из базы.
 * При выборе снова строим ту же пятёрку под сотрудником. Чтение текста пишем в аудит, без отметки прочтения и присутствия. */
export async function customerHistory(ctx: StaffContext, input: unknown) {
  const actor = requireHuman(ctx);
  const parsed = historyInput.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const { number, selected } = parsed.data;
  const [base] = await withActor(actor, (tx) =>
    tx.select({ author: tickets.authorId, org: tickets.orgId }).from(tickets)
      .where(and(eq(tickets.number, number), eq(tickets.senderUnconfirmed, false), ne(tickets.orgId, SERVICE_ORG_ID))),
  );
  if (!base || (await guestSenders([base.author])).has(base.author)) return null;

  const result = await withActor(actor, async (tx) => {
    const recent = tx.select({ ...summary, ticketId: tickets.ticketId })
      .from(tickets)
      .innerJoin(origin, and(eq(origin.number, number), eq(origin.orgId, tickets.orgId), eq(origin.authorId, tickets.authorId), eq(origin.senderUnconfirmed, false)))
      .where(and(eq(tickets.orgId, base.org), eq(tickets.authorId, base.author), ne(tickets.number, number), eq(tickets.senderUnconfirmed, false)))
      .orderBy(desc(tickets.createdOn), desc(tickets.ticketId))
      .limit(OTHER_TICKETS);
    if (selected === undefined) {
      const items = (await recent).map(({ number, title, source, status, createdOn }) => ({ number, title, source, status, createdOn }));
      return { kind: 'list' as const, items };
    }
    const allowed = recent.as('allowed');
    const [row] = await tx.select({ item: summary, ticketId: tickets.ticketId, description: tickets.description })
      .from(tickets).innerJoin(allowed, eq(allowed.ticketId, tickets.ticketId)).where(eq(tickets.number, selected));
    if (!row) return null;
    const m = ticketMessages;
    const messages = await tx.select({ authorId: m.authorId, authorType: m.authorType, body: m.body, createdOn: m.createdOn })
      .from(m).where(and(eq(m.ticketId, row.ticketId), eq(m.orgId, base.org), eq(m.isInternal, false)))
      .orderBy(desc(m.createdOn), desc(m.messageId)).limit(PUBLIC_MESSAGES + 1);
    await logStaffTicketAccessTx(tx, actor, { ticketId: row.ticketId, orgId: base.org, number: row.item.number });
    return { kind: 'detail' as const, item: row.item, description: row.description, messages };
  });
  if (!result || result.kind === 'list') return result;
  const visible = result.messages.slice(0, PUBLIC_MESSAGES).reverse();
  const names = await namesOf(actor, visible.flatMap((m) => m.authorId ? [m.authorId] : []));
  return {
    ...result,
    hasEarlier: result.messages.length > PUBLIC_MESSAGES,
    messages: visible.map(({ authorId, ...message }) => ({ ...message, author: authorId ? names.get(authorId) ?? null : null })),
  };
}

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
  return historyPage(actor, personScope(userId, orgIds));
}

function personScope(userId: string, orgIds: string[] | null) {
  return and(
    // Два поиска по индексам (автор, подписчик) и объединение.
    sql`${tickets.ticketId} in (select t.ticket_id from hdt_tickets t where t.author_id = ${userId}::uuid
        union select w.ticket_id from hdt_ticket_watchers w where w.user_id = ${userId}::uuid)`,
    orgIds ? inArray(tickets.orgId, orgIds) : undefined,
  )!;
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
  return historyPage(actor, eq(tickets.orgId, org.data), before);
}

const ticketHistoryInput = z.strictObject({
  orgId: z.uuid(),
  userId: z.uuid().optional(),
  q: z.string().max(120).trim().default(''),
  status: z.enum(TICKET_STATUSES).optional(),
  source: z.enum(TICKET_SOURCES).optional(),
  before: z.strictObject({
    at: z.iso.datetime({ precision: 3 }), number: z.int().positive(), signature: z.string().regex(/^[\w-]{43}$/),
  }).optional(),
});

type HistoryInput = z.infer<typeof ticketHistoryInput>;
export type HistoryCursor = NonNullable<HistoryInput['before']>;

// Продолжение привязано к сотруднику, карточке, отбору и порядку страниц PostgreSQL.
function signPosition(actor: StaffActor, { orgId, userId, q, status, source }: HistoryInput, at: string, number: number) {
  const key = createHmac('sha256', env.BETTER_AUTH_SECRET).update('hub:ticket-history:postgres:v1').digest();
  const scope = [actor.userId, actor.staffRole, orgId, userId, q, status, source, at, number];
  return createHmac('sha256', key).update(JSON.stringify(scope)).digest('base64url');
}

/** Первая порция приходит при открытии карточки, следующие подгружает серверное действие. */
export function ticketHistoryCursor(ctx: StaffContext, input: unknown, last: HistoryTicket): HistoryCursor {
  const actor = requireHuman(ctx);
  const parsed = ticketHistoryInput.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const at = last.createdOn.toISOString();
  const number = last.number;
  return { at, number, signature: signPosition(actor, parsed.data, at, number) };
}

/** SRCH1. Для каждого запроса заново проверяем карточку и состав истории, включая продолжение. */
export async function searchTicketHistory(ctx: StaffContext, input: unknown) {
  const actor = requireHuman(ctx);
  const parsed = ticketHistoryInput.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const { orgId, userId, q, status, source, before } = parsed.data;
  const search = parseSearch(q);
  if (search.tooShort) throw new HdtError('invalid_input');
  if (before) {
    const expected = signPosition(actor, parsed.data, before.at, before.number);
    if (!timingSafeEqual(Buffer.from(before.signature), Buffer.from(expected))) throw new HdtError('invalid_input');
  }
  let scope: SQL;
  if (userId) {
    const member = await memberForStaff(ctx, orgId, userId);
    if (!member) throw new HdtError('not_found');
    // Как в personCard: после слияния остаются обращения из "Неопознанных",
    // у гостя обращения могли уже перейти в действующую организацию.
    scope = personScope(member.userId, orgId === SERVICE_ORG_ID ? null : [orgId, SERVICE_ORG_ID]);
  } else {
    const org = await getOrganization(ctx, orgId);
    if (!org) throw new HdtError('not_found');
    scope = eq(tickets.orgId, org.orgId);
  }
  const filtered = and(
    scope,
    status && eq(tickets.status, status),
    source && eq(tickets.source, source),
    or(search.number !== undefined ? eq(tickets.number, search.number) : undefined,
      search.text ? searchText(tickets.title, search.text) : undefined),
  )!;
  const page = await historyPage(actor, filtered, before && { at: new Date(before.at), number: before.number });
  const next = page.hasMore ? ticketHistoryCursor(ctx, parsed.data, page.rows.at(-1)!) : undefined;
  return { ...page, next };
}

async function historyPage(actor: StaffActor, scope: SQL, before?: { at: Date; number: number | null }) {
  // При совпадении миллисекунды все обращения идут до звонков. После обращения остаются меньшие номера.
  const eligible = and(
    scope,
    before && lt(tickets.createdOn, new Date(before.at.getTime() + (before.number === null ? 0 : 1))),
    before?.number != null ? or(lt(tickets.createdOn, before.at), lt(tickets.number, before.number)) : undefined,
  );
  const rows = await withActor(actor, (tx) => {
    // Индекс i38 даёт границу страницы по точному времени. Включаем всю граничную миллисекунду,
    // чтобы упорядочить совпадения по номеру и не сортировать историю целиком (HDT2 М17, CC1 П09).
    const recent = tx.select({ createdOn: tickets.createdOn }).from(tickets).where(eligible)
      .orderBy(desc(tickets.createdOn), desc(tickets.ticketId)).limit(HISTORY_TICKETS + 1).as('recent');
    const start = tx.select({ at: sql<Date>`date_trunc('milliseconds', min(${recent.createdOn}))` }).from(recent);
    return tx.select(columns).from(tickets)
      .where(and(eligible, gte(tickets.createdOn, start)))
      .orderBy(desc(sql`date_trunc('milliseconds', ${tickets.createdOn})`), desc(tickets.number))
      .limit(HISTORY_TICKETS + 1);
  });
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
