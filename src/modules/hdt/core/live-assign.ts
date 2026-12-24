import 'server-only';
import { and, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { readSlaConfig } from '@/modules/hdr/api';
import type { StaffMember } from '@/modules/hdu/api/automation';
import { type AvailabilityStatus, CHAT_OPEN_STATUSES, LIVE_LINE_ROLES, LIVE_SEEN_TIMEOUT_MIN, type Priority, type Queue } from '../pref';
import { agentAvailability, ticketEvents, tickets } from '../schema';
import { nextWorkStart } from '../sla';
import { lockDistribution, roomForSource } from './capacity';
import { notifyClientChatTx } from './mode';
import { calendarFor, refreshSla, slaStarts } from './sla';

// Модуль hdt, слой core: доступность сотрудников и распределение живых чатов (веха C3, ТЗ 19.9, CH-38, CH-39;
// план C3, решения 4-6; решение 0268, ответ 1 и отступление 1).

const OPEN = [...CHAT_OPEN_STATUSES];

/** Своё состояние: строка заводится при первом выходе на линию, признак рабочего места обновляется сразу. */
export async function setOwnAvailabilityTx(actor: StaffActor, status: AvailabilityStatus, now: Date): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(agentAvailability)
      .values({ userId: actor.userId, status, seenOn: now })
      .onConflictDoUpdate({ target: agentAvailability.userId, set: { status, seenOn: now } }),
  );
}

/** Признак открытого рабочего места (перепроверка потока раз в минуту): только у тех, кто не "Не на линии". */
export async function touchOwnAvailabilityTx(actor: StaffActor, now: Date): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .update(agentAvailability)
      .set({ seenOn: now })
      .where(and(eq(agentAvailability.userId, actor.userId), ne(agentAvailability.status, 'offline'))),
  );
}

/** Предел одновременных чатов сотрудника: только администратор (защитный триггер). Строки нет: заводится "Не на линии". */
export async function setMaxLiveChatsTx(admin: StaffActor, userId: string, max: number): Promise<void> {
  await withActor(admin, async (tx) => {
    const before = (await tx.select({ max: agentAvailability.maxLiveChats }).from(agentAvailability).where(eq(agentAvailability.userId, userId)).limit(1).for('update'))[0];
    const updated = await tx.update(agentAvailability).set({ maxLiveChats: max }).where(eq(agentAvailability.userId, userId)).returning({ userId: agentAvailability.userId });
    // Смена параметра сотрудника в журнале аудита в той же транзакции (проверка C3, находка 9).
    if (updated.length > 0 && before && before.max !== max)
      await writeAudit(tx, { action: 'staff.max_live_chats_changed', objectType: 'staff', objectId: userId, diff: { from: before.max, to: max } });
    if (updated.length > 0) return;
    // Своей строки у администратора может не быть: чужую заводит система, а не администратор (политика вставки своей строки).
    if (userId === admin.userId) await tx.insert(agentAvailability).values({ userId, maxLiveChats: max });
    else throw new Error('hdt: строки доступности нет');
  });
}

export type AvailabilityRow = { userId: string; status: AvailabilityStatus; maxLiveChats: number; liveChats: number; seenOn: Date | null };

/**
 * Доступность сотрудников с числом их живых открытых чатов: раздел "Чаты" и карточка сотрудника. activeOr: только
 * не "Не на линии" и строка этого сотрудника (раздел "Чаты", HDT2, М20): ушедшим чаты не считаются.
 */
export async function availabilityRowsTx(tx: Tx, opts: { activeOr?: string } = {}): Promise<AvailabilityRow[]> {
  const result = await tx.execute<{ user_id: string; status: AvailabilityStatus; max_live_chats: number; live: number; seen_on: Date | string | null }>(sql`
    select a.user_id, a.status, a.max_live_chats, a.seen_on,
           (select count(*)::int from hdt_tickets t where t.assignee_id = a.user_id and t.mode = 'live' and t.status in (${sql.join(OPEN.map((s) => sql`${s}`), sql`, `)})) as live
      from hdt_agent_availability a
     ${opts.activeOr ? sql`where a.status <> 'offline' or a.user_id = ${opts.activeOr}::uuid` : sql``}`);
  return result.rows.map((r) => ({ userId: r.user_id, status: r.status, maxLiveChats: r.max_live_chats, liveChats: r.live, seenOn: r.seen_on ? new Date(r.seen_on) : null }));
}

/**
 * Отметка раздела "Чаты" (HDT2, М20): меняется, когда меняются живые чаты (новый, назначение, ответ, статус) или
 * состояние сотрудников на линии. Страница опрашивает её и перечитывается только при изменении.
 */
export async function chatsStampTx(tx: Tx): Promise<string> {
  const open = sql.join(OPEN.map((s) => sql`${s}`), sql`, `);
  const result = await tx.execute<{ chats: number; chats_on: string | null; agents: number; agents_on: string | null }>(sql`
    select (select count(*)::int from hdt_tickets t where t.mode = 'live' and t.merged_into_id is null and t.status in (${open})) as chats,
           (select max(t.modified_on)::text from hdt_tickets t where t.mode = 'live' and t.merged_into_id is null and t.status in (${open})) as chats_on,
           (select count(*)::int from hdt_agent_availability a where a.status <> 'offline') as agents,
           (select max(a.status_changed_on)::text from hdt_agent_availability a) as agents_on`);
  const row = result.rows[0];
  return row ? `${row.chats}|${row.chats_on ?? ''}|${row.agents}|${row.agents_on ?? ''}` : '';
}

/** Система: 10 минут без открытого рабочего места переводят в "Не на линии" (решение 4). Возвращает таких сотрудников. */
export async function offlineStaleTx(tx: Tx, now: Date): Promise<string[]> {
  const border = new Date(now.getTime() - LIVE_SEEN_TIMEOUT_MIN * 60_000);
  const rows = await tx
    .update(agentAvailability)
    .set({ status: 'offline' })
    .where(and(ne(agentAvailability.status, 'offline'), or(isNull(agentAvailability.seenOn), lt(agentAvailability.seenOn, border))))
    .returning({ userId: agentAvailability.userId });
  return rows.map((r) => r.userId);
}

/** Система: сотрудник ушёл из справочника (роль без чатов, отключён) - "Не на линии". Возвращает таких сотрудников. */
export async function offlineMissingTx(tx: Tx, keep: readonly string[]): Promise<string[]> {
  const ids = [...new Set(keep)];
  const rows = await tx
    .update(agentAvailability)
    .set({ status: 'offline' })
    .where(ids.length > 0 ? and(ne(agentAvailability.status, 'offline'), sql`${agentAvailability.userId} <> all(${sql`array[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::uuid[]`})`) : ne(agentAvailability.status, 'offline'))
    .returning({ userId: agentAvailability.userId });
  return rows.map((r) => r.userId);
}

/**
 * Живые открытые чаты этих сотрудников по очереди создания (проверка 07.12.2026): сотрудник ушёл с линии, клиент в
 * чате ждёт сейчас, чат перепроверяется и распределяется заново.
 */
export async function liveChatsOfTx(tx: Tx, userIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return [];
  const rows = await tx
    .select({ ticketId: tickets.ticketId })
    .from(tickets)
    .where(and(eq(tickets.mode, 'live'), inArray(tickets.assigneeId, ids), isNull(tickets.mergedIntoId), inArray(tickets.status, OPEN)))
    .orderBy(tickets.createdOn);
  return rows.map((r) => r.ticketId);
}

/**
 * Живые открытые чаты, исполнитель которых не "На линии" (или строки доступности нет): освобождение при уходе с линии
 * сорвалось, а следующий шаг chat.tick ушедших заново не находит (HDT2, К14). Перепроверка снимает их по одному.
 */
export async function liveChatsOfAbsentTx(tx: Tx, limit = 200): Promise<string[]> {
  const rows = await tx.execute<{ ticket_id: string }>(sql`
    select t.ticket_id from hdt_tickets t
     where t.mode = 'live' and t.assignee_id is not null and t.merged_into_id is null
       and t.status in (${sql.join(OPEN.map((s) => sql`${s}`), sql`, `)})
       and not exists (select 1 from hdt_agent_availability a where a.user_id = t.assignee_id and a.status = 'online')
     order by t.created_on
     limit ${limit}`);
  return rows.rows.map((r) => r.ticket_id);
}

/**
 * Кому назначить чат (ответ владельца 1): на линии, рабочее место открыто не позже 10 минут назад, живых открытых
 * чатов меньше предела; меньше живых чатов, при равенстве тот, кому чат назначали раньше всех, затем по
 * идентификатору. Под блокировкой транзакции: два процесса не превысят предел и не выберут по устаревшим числам.
 */
async function pickLiveAgentTx(tx: Tx, candidates: readonly string[], now: Date, source: string): Promise<string | null> {
  const ids = [...new Set(candidates)];
  if (ids.length === 0) return null;
  await lockDistribution(tx);
  const list = sql`array[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::uuid[]`;
  const border = new Date(now.getTime() - LIVE_SEEN_TIMEOUT_MIN * 60_000);
  const open = sql.join(OPEN.map((s) => sql`${s}`), sql`, `);
  const result = await tx.execute<{ user_id: string }>(sql`
    select a.user_id
      from hdt_agent_availability a
      join unnest(${list}) as c(user_id) on c.user_id = a.user_id
      left join lateral (select count(*)::int as live from hdt_tickets t
                          where t.assignee_id = a.user_id and t.mode = 'live' and t.status in (${open})) load on true
      left join lateral (select e.created_on from hdt_ticket_events e
                          where e.kind = 'assignee' and e.payload ->> 'to' = a.user_id::text and e.payload ->> 'live' = 'true'
                          order by e.created_on desc limit 1) last on true
     where a.status = 'online' and a.seen_on >= ${border.toISOString()}::timestamptz and load.live < a.max_live_chats
       and ${roomForSource(sql`a.user_id`, source)}
     order by load.live, last.created_on nulls first, a.user_id
     limit 1`);
  return result.rows[0]?.user_id ?? null;
}

/** Кто может получить чат линии: роль линии и администратор, вышедший на линию (решение 5). */
export function liveCandidates(roster: readonly StaffMember[], queue: Queue): StaffMember[] {
  const roles: readonly string[] = LIVE_LINE_ROLES[queue] ?? [];
  return roster.filter((m) => roles.includes(m.role) || m.role === 'admin');
}

export type LiveAssignResult = { assignedTo: string } | { skipped: 'not_live' | 'assigned' | 'ai_active' | 'closed' | 'off_hours' | 'nobody' };

/**
 * Назначает живой чат сотруднику на линии (CH-38). Только система. Обращение не живое, уже с исполнителем, помощник
 * ещё отвечает, решено или закрыто, нерабочее время, никого свободного: без изменений. Назначение пишет внутреннее
 * событие истории assignee с отметкой live и запись журнала ticket.assigned в той же транзакции.
 */
export async function assignLiveChatTx(tx: Tx, ticketId: string, roster: readonly StaffMember[], now: Date): Promise<LiveAssignResult> {
  const actor = await tx.execute<{ type: string }>(sql`select app.actor_type() as type`);
  if (actor.rows[0]?.type !== 'system') throw new Error('hdt: чат назначает только система');
  const [t] = await tx
    .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, source: tickets.source, mode: tickets.mode, status: tickets.status, assigneeId: tickets.assigneeId, queue: tickets.queue, aiState: tickets.aiState, priority: tickets.priority, mergedIntoId: tickets.mergedIntoId })
    .from(tickets)
    .where(eq(tickets.ticketId, ticketId))
    .limit(1)
    .for('update');
  if (!t || t.mode !== 'live') return { skipped: 'not_live' };
  if (t.assigneeId) return { skipped: 'assigned' };
  if (t.aiState === 'active') return { skipped: 'ai_active' };
  if (t.mergedIntoId || !(OPEN as string[]).includes(t.status)) return { skipped: 'closed' };
  const config = await readSlaConfig(tx);
  if (nextWorkStart(now, calendarFor(config, t.priority as Priority))) return { skipped: 'off_hours' };
  const candidates = liveCandidates(roster, t.queue as Queue);
  const picked = await pickLiveAgentTx(tx, candidates.map((m) => m.userId), now, t.source);
  const member = candidates.find((m) => m.userId === picked);
  if (!member) return { skipped: 'nobody' };
  await tx.update(tickets).set({ assigneeId: member.userId }).where(eq(tickets.ticketId, t.ticketId));
  const payload = { from: null, to: member.userId, toName: member.name, live: true };
  await tx.insert(ticketEvents).values({ orgId: t.orgId, ticketId: t.ticketId, kind: 'assignee', actorType: 'system', payload, isInternal: true });
  await writeAudit(tx, { action: 'ticket.assigned', objectType: 'ticket', objectId: t.ticketId, orgId: t.orgId, diff: payload });
  // Срок первого ответа живого чата от момента назначения (ТЗ 19.18; план C3, решение 7): назначение идёт только в
  // рабочее время и только при свободном сотруднике на линии.
  await refreshSla(tx, t.ticketId, now, { liveSlaOn: now });
  // Полоса чата клиента узнаёт о сотруднике в чате сигналом без данных (проверка 07.12.2026).
  await notifyClientChatTx(tx, t.ticketId);
  return { assignedTo: member.userId };
}

/** Живые чаты без исполнителя, где помощник уже не отвечает: ждут сотрудника (раздел "Чаты", "Ждут ответа"). */
export async function waitingLiveChatsTx(tx: Tx, limit: number): Promise<string[]> {
  const rows = await tx
    .select({ ticketId: tickets.ticketId })
    .from(tickets)
    .where(and(eq(tickets.mode, 'live'), isNull(tickets.assigneeId), isNull(tickets.mergedIntoId), inArray(tickets.status, OPEN), ne(tickets.aiState, 'active')))
    .orderBy(tickets.createdOn)
    .limit(limit);
  return rows.map((r) => r.ticketId);
}

export type LiveChatRow = {
  number: number;
  title: string;
  authorId: string;
  orgId: string;
  queue: string;
  status: string;
  aiState: string;
  assigneeId: string | null;
  firstResponseDueOn: Date | null;
  firstRespondedOn: Date | null;
  createdOn: Date;
  priority: Priority;
  /** От какого момента идёт срок первого ответа (slaStarts). */
  slaStartOn: Date;
  lastMessageOn: Date | null;
  preview: string;
  lastAuthor: string;
};

/** Живые открытые чаты для раздела "Чаты" (19.14): сотрудник видит все обращения, отбор по линии делает экран. */
export async function liveChatsTx(tx: Tx, limit: number, after?: number): Promise<LiveChatRow[]> {
  const result = await tx.execute<{
    number: number;
    author_id: string;
    title: string;
    org_id: string;
    queue: string;
    status: string;
    ai_state: string;
    assignee_id: string | null;
    first_response_due_on: Date | string | null;
    first_responded_on: Date | string | null;
    created_on: Date | string;
    priority: Priority;
    bound_on: Date | string | null;
    ai_handoff_on: Date | string | null;
    live_sla_on: Date | string | null;
    callback_sla_on: Date | string | null;
    last_message_on: Date | string | null;
    preview: string;
    last_author: string;
  }>(sql`
    select t.number, t.title, t.author_id, t.org_id, t.queue, t.status, t.ai_state, t.assignee_id, t.first_response_due_on, t.first_responded_on, t.created_on,
           t.priority, t.bound_on, t.ai_handoff_on, t.live_sla_on, t.callback_sla_on,
           recent.created_on as last_message_on, left(coalesce(recent.body, t.description), 160) as preview,
           coalesce(recent.author_type, 'client') as last_author
      from hdt_tickets t
      left join lateral (
        select m.created_on, m.author_type, m.body
          from hdt_ticket_messages m
         where m.ticket_id = t.ticket_id and not m.is_internal
         order by m.created_on desc, m.message_id desc
         limit 1
      ) recent on true
     where t.mode = 'live' and t.merged_into_id is null and t.status in (${sql.join(OPEN.map((s) => sql`${s}`), sql`, `)})
       ${after ? sql`and (t.created_on, t.number) > (select c.created_on, c.number from hdt_tickets c where c.number = ${after})` : sql``}
     order by t.created_on, t.number
     limit ${limit}`);
  const date = (v: Date | string | null) => (v ? new Date(v) : null);
  return result.rows.map((r) => ({
    number: Number(r.number),
    title: r.title,
    authorId: r.author_id,
    orgId: r.org_id,
    queue: r.queue,
    status: r.status,
    aiState: r.ai_state,
    assigneeId: r.assignee_id,
    firstResponseDueOn: date(r.first_response_due_on),
    firstRespondedOn: date(r.first_responded_on),
    createdOn: new Date(r.created_on),
    priority: r.priority,
    slaStartOn: slaStarts({ createdOn: new Date(r.created_on), boundOn: date(r.bound_on), aiHandoffOn: date(r.ai_handoff_on), mode: 'live', liveSlaOn: date(r.live_sla_on), callbackSlaOn: date(r.callback_sla_on) }).firstResponse,
    lastMessageOn: date(r.last_message_on),
    preview: r.preview,
    lastAuthor: r.last_author,
  }));
}

/**
 * Чат вернулся в живой режим (CH-40; план C3, решение 8) или его исполнитель ушёл с линии (проверка 07.12.2026):
 * исполнитель остаётся, если он на линии, рабочее место открыто и предел не превышен; иначе система снимает его
 * (событие истории и журнал в той же транзакции), чтобы чат распределился заново. true: исполнитель снят.
 */
export async function releaseUnavailableAssigneeTx(tx: Tx, ticketId: string, now: Date): Promise<boolean> {
  const [t] = await tx
    .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, mode: tickets.mode, assigneeId: tickets.assigneeId })
    .from(tickets)
    .where(eq(tickets.ticketId, ticketId))
    .limit(1)
    .for('update');
  if (!t || t.mode !== 'live' || !t.assigneeId) return false;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hdt.live_assign'))`);
  const border = new Date(now.getTime() - LIVE_SEEN_TIMEOUT_MIN * 60_000).toISOString();
  const open = sql.join(OPEN.map((s) => sql`${s}`), sql`, `);
  const ok = await tx.execute<{ ok: boolean }>(sql`
    select (a.status = 'online' and a.seen_on >= ${border}::timestamptz
            and (select count(*) from hdt_tickets x where x.assignee_id = a.user_id and x.mode = 'live' and x.status in (${open})) <= a.max_live_chats) as ok
      from hdt_agent_availability a where a.user_id = ${t.assigneeId}`);
  if (ok.rows[0]?.ok) return false;
  await tx.update(tickets).set({ assigneeId: null }).where(eq(tickets.ticketId, t.ticketId));
  const payload = { from: t.assigneeId, to: null, toName: null, live: true };
  await tx.insert(ticketEvents).values({ orgId: t.orgId, ticketId: t.ticketId, kind: 'assignee', actorType: 'system', payload, isInternal: true });
  await writeAudit(tx, { action: 'ticket.assigned', objectType: 'ticket', objectId: t.ticketId, orgId: t.orgId, diff: payload });
  await notifyClientChatTx(tx, t.ticketId);
  return true;
}
