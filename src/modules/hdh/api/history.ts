import 'server-only';
import * as z from 'zod';
import type { StaffActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { ticketNumbers } from '@/modules/hdt/api/calls';
import { type HistoryTicket, historyTicketNumbers, ticketSourcesOfOrg, ticketsOfOrg, ticketsOfPerson } from '@/modules/hdt/api/history';
import type { TicketSource } from '@/modules/hdt/pref';
import { getOrganization, namesOf } from '@/modules/hdu/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { type IdentityKind, orgIdentityCounts, personCallNumbers, personForStaff, type PersonView } from '@/modules/hdu/api/person-card';
import { callsOfOrgTx, callsOfUserTx, groupsOfOrgTx, type HistoryCallRow, type OrgGroupRow } from '../core/history';
import { maskedNumber } from '../core/calls';
import { HdhError } from '../error';
import type { CallDirection, CallOutcome, CallStatus } from '../pref';
import { LINE_ROLES } from './calls';

// Модуль hdh, слой api: карточка клиента (человека) и вкладка "Все каналы" карточки организации у сотрудника (веха
// C7; CH-07, CH-52; ТЗ 19.14; план C7, решения 10-13; решение 0274). Единая история по каналам: привязки, обращения
// и звонки. Своих копий данных и своих правил видимости нет: человек проверяется чтением участника организации,
// обращения читаются под актором сотрудника общими запросами модуля обращений, звонки под ним же.
// Права: карточку видят все сотрудники-люди, как карточку организации; звонки только роли линии. Номер телефона
// везде частично, идентификатор Telegram не отдаётся. Открытие карточки в журнал аудита не пишется; ничего не
// кешируется.

/** Сколько последних звонков показывает карточка (план C7, решения 10 и 11). Меняется здесь. */
export const HISTORY_CALLS = 20;

export type { HistoryTicket, IdentityKind, PersonView };
export type { PersonIdentity } from '@/modules/hdu/api/person-card';

export type HistoryCall = {
  callId: string;
  direction: CallDirection;
  status: CallStatus;
  outcome: CallOutcome | null;
  /** Номер частично (решение 0271, отступление 5). Скрытый номер: null. */
  number: string | null;
  confirmed: boolean;
  startedOn: Date;
  durationS: number | null;
  ticketNumber: number | null;
};

export type PersonCardView = {
  org: PersonView['org'];
  person: Omit<PersonView, 'org'>;
  tickets: HistoryTicket[];
  ticketsMore: boolean;
  /** Звонки человека; null: роль сотрудника блока звонков не видит. Человек по номеру не подтверждён (C-T4). */
  calls: HistoryCall[] | null;
  /** Звонков больше, чем показано (HISTORY_CALLS): только тогда пометка "показаны последние". */
  callsMore: boolean;
};

export type FeedEntry = { at: Date; personId: string | null; personName: string | null } & ({ kind: 'ticket'; ticket: HistoryTicket } | { kind: 'call'; call: HistoryCall });

export type OrgChannelsView = {
  groups: OrgGroupRow[];
  identityCounts: Partial<Record<IdentityKind, number>>;
  sources: { source: TicketSource; count: number }[];
  /** Последние обращения и звонки участников одной лентой, свежие первыми. */
  feed: FeedEntry[];
  next?: string;
  previous?: boolean;
  ticketsMore: boolean;
  /** Звонки входят в ленту (роль линии). */
  callsShown: boolean;
};

/** Сотрудник-человек: карточки видят все роли, кроме AI-сотрудника; клиент и посетитель сюда не попадают. */
function requireHuman(ctx: StaffContext): StaffActor {
  const role: string | undefined = ctx?.actor?.type === 'staff' ? ctx.actor.staffRole : undefined;
  if (!role || role === 'agent_bot') throw new HdhError('forbidden');
  return ctx.actor;
}

const seesCalls = (actor: StaffActor) => LINE_ROLES.includes(actor.staffRole);

async function callViews(ctx: StaffContext, rows: HistoryCallRow[], orgId: string): Promise<HistoryCall[]> {
  const ids = [...new Set(rows.flatMap((r) => (r.ticketId ? [r.ticketId] : [])))];
  const numbers = orgId === SERVICE_ORG_ID ? await ticketNumbers(ctx.actor, ids) : await historyTicketNumbers(ctx, { orgId, ids });
  return rows.map((r) => ({
    callId: r.callId,
    direction: r.direction,
    status: r.status,
    outcome: r.outcome,
    number: maskedNumber(r.clientNumber),
    confirmed: !!r.identityCheckedOn,
    startedOn: r.startedOn,
    durationS: r.durationS,
    ticketNumber: r.ticketId ? (numbers.get(r.ticketId) ?? null) : null,
  }));
}

const personInput = z.object({ orgId: z.uuid(), userId: z.uuid() }).strict();

/**
 * Карточка клиента (CH-52): человек организации из адреса страницы, его каналы, последние обращения (автор или
 * участник) и звонки. Нет такого участника в этой организации или адрес негодный: null ("не найдено").
 */
export async function personCard(ctx: StaffContext, input: unknown): Promise<PersonCardView | null> {
  const actor = requireHuman(ctx);
  const parsed = personInput.safeParse(input);
  if (!parsed.success) return null;
  const { orgId, userId } = parsed.data;
  const found = await personForStaff(ctx, orgId, userId);
  if (!found) return null;
  const { org, ...person } = found;
  const isService = org.isService;
  // Обращения человека в этой организации и те, что ещё ждут привязки в "Неопознанных" (перешли от гостя слиянием).
  // У гостя организацией не ограничиваются: его обращение сотрудник мог уже привязать к организации клиента.
  const [tickets, callRows] = await Promise.all([
    ticketsOfPerson(ctx, { userId: person.userId, orgIds: isService ? null : [org.orgId, SERVICE_ORG_ID] }),
    // На один звонок больше предела: признак "есть ещё" (проверка C7, И12).
    seesCalls(actor) ? callsOfUserTx(actor, {
      orgId: isService ? null : org.orgId,
      userId: person.userId,
      numbers: isService ? await personCallNumbers(ctx, person.userId) : [],
      limit: HISTORY_CALLS + 1,
    }) : Promise.resolve(null),
  ]);
  return {
    org,
    person,
    tickets: tickets.rows,
    ticketsMore: tickets.hasMore,
    calls: callRows ? await callViews(ctx, callRows.slice(0, HISTORY_CALLS), org.orgId) : null,
    callsMore: (callRows?.length ?? 0) > HISTORY_CALLS,
  };
}

/**
 * Вкладка "Все каналы" карточки организации (CH-07, CH-52): группы, счётчики привязок участников, обращения по
 * источникам за 90 дней, последние обращения и звонки всех участников одной лентой. Организации нет: null. У
 * служебной организации "Неопознанные" вкладки нет: она свела бы в одну ленту посторонних людей (решение 12).
 */
export async function orgChannels(ctx: StaffContext, orgIdRaw: unknown, cursor?: string): Promise<OrgChannelsView | null> {
  const actor = requireHuman(ctx);
  const fields = cursor?.split('~');
  const boundary = z.tuple([z.iso.datetime(), z.union([z.uuid(), z.string().regex(/^[1-9]\d{0,14}$/)])]);
  if (fields && !boundary.safeParse(fields).success) return null;
  const before = fields ? {
    at: new Date(fields[0]!),
    number: fields[1]!.includes('-') ? null : Number(fields[1]),
    callId: fields[1]!.includes('-') ? fields[1]! : null,
  } : undefined;
  const parsed = z.uuid().safeParse(orgIdRaw);
  if (!parsed.success || parsed.data === SERVICE_ORG_ID) return null;
  const org = await getOrganization(ctx, parsed.data);
  if (!org) return null;
  const callsShown = seesCalls(actor);
  const [groups, identityCounts, sources, tickets, callRows] = await Promise.all([
    groupsOfOrgTx(actor, org.orgId),
    orgIdentityCounts(ctx, org.orgId),
    ticketSourcesOfOrg(ctx, org.orgId),
    ticketsOfOrg(ctx, org.orgId, before),
    callsShown ? callsOfOrgTx(actor, { orgId: org.orgId, limit: HISTORY_CALLS + 1, before }) : Promise.resolve([]),
  ]);
  const callList = await callViews(ctx, callRows, org.orgId);
  const callOwner = new Map(callRows.map((r) => [r.callId, r.userId]));
  const names = await namesOf(actor, [...tickets.rows.map((t) => t.authorId), ...callRows.flatMap((r) => (r.userId ? [r.userId] : []))]);
  const entry = (personId: string | null) => ({ personId, personName: personId ? (names.get(personId) ?? null) : null });
  const feed: FeedEntry[] = [
    ...tickets.rows.map((ticket) => ({ kind: 'ticket' as const, at: ticket.createdOn, ticket, ...entry(ticket.authorId) })),
    ...callList.map((call) => ({ kind: 'call' as const, at: call.startedOn, call, ...entry(callOwner.get(call.callId) ?? null) })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  // При равном времени сначала идут обращения, затем звонки. Внутри источника порядок задаёт запрос.
  const page = feed.slice(0, HISTORY_CALLS);
  const last = page.at(-1);
  const next = last && (feed.length > page.length || tickets.hasMore)
    ? last.at.toISOString() + '~' + (last.kind === 'call' ? last.call.callId : last.ticket.number)
    : undefined;
  return { groups, identityCounts, sources, feed: page, next, previous: Boolean(cursor), ticketsMore: tickets.hasMore, callsShown };
}
