import 'server-only';
import { and, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { clientTimeZone } from '@/i18n/time-zone';
import type { StaffContext } from '@/modules/hdc/api';
import { attempts, outcomes } from '@/modules/hdt/api/contacts';
import { ticketSourcesInTx } from '@/modules/hdt/api/history';
import { timelinePerson, timelineSources } from '@/modules/hdt/api/timeline';
import { TICKET_SOURCES, type TicketSource } from '@/modules/hdt/pref';
import { listStaffDirectory, memberForStaff, namesOf, pageMembersForStaff } from '@/modules/hdu/api';
import { identityCountsInTx } from '@/modules/hdu/api/person-card';
import { maskedNumber } from '../core/calls';
import { groupsOfOrgInTx } from '../core/history';
import { HdhError } from '../error';
import { isLine } from './guards';
import { callRevision } from './timeline-identity';

const kinds = [
  'ticket',
  'call',
  'contact',
  'task',
  'promise',
  'transfer',
  'attempt',
  'care',
  'assign',
  'setPerson',
  'claim',
  'reschedule',
  'fulfil',
  'cancel',
  'dial',
  'finish',
] as const;
const filters = z.strictObject({
  before: z.string().max(100).optional(),
  owner: z.uuid().optional(),
  person: z.uuid().optional(),
  memberQuery: z.string().trim().max(100).optional(),
  channel: z.enum(TICKET_SOURCES).optional(),
  kind: z.enum(kinds).optional(),
  outcome: z.enum([...outcomes, ...attempts, 'ticket', 'not_client']).optional(),
  from: z.iso
    .date()
    .min(10)
    .refine((s) => !s.startsWith('0000'))
    .optional(),
  to: z.iso
    .date()
    .min(10)
    .refine((s) => !s.startsWith('0000'))
    .optional(),
});
const cursor = z.tuple([z.iso.datetime({ precision: 6 }), z.enum(kinds), z.uuid()]);
const size = 20;

type Row = {
  id: string;
  kind: (typeof kinds)[number];
  stamp: string;
  person: string | null;
  owner: string | null;
  channel: TicketSource | null;
  status: string | null;
  outcome: string | null;
  number: string | null;
  title: string | null;
  contactId: string | null;
  taskId: string | null;
  goal: string | null;
  due: Date | null;
  phone: string | null;
  direction: string | null;
  duration: number | null;
  initialDue: Date | null;
  reason: string | null;
  assignee: string | null;
  revision: string | null;
  confirmed: boolean;
};

// Общий курсор сохраняет микросекунды PostgreSQL. Все отборы применяются до LIMIT.
export async function orgTimeline(ctx: StaffContext, raw: unknown, input: unknown = {}, timeZone?: string) {
  if (ctx?.actor?.type !== 'staff' || String(ctx.actor.staffRole) === 'agent_bot') throw new HdhError('forbidden');
  const zone = clientTimeZone(timeZone);
  const org = z.uuid().safeParse(raw);
  const parsed = filters.safeParse(input);
  if (!org.success || !parsed.success) return null;
  const orgId = org.data;
  const q = parsed.data;
  const key = cursor.safeParse(q.before?.split('~'));
  if ((q.before && !key.success) || (q.from && q.to && q.from > q.to)) return null;
  const before = key.data;
  const firstPage = !before && !q.person && !q.owner && !q.channel && !q.kind && !q.outcome && !q.from && !q.to;
  const access = await timelineSources(ctx, orgId, firstPage ? size + 1 : undefined);
  if (!access) return null;
  const selected = q.person ? await memberForStaff(ctx, orgId, q.person) : null;
  if (q.person && !selected) return null;
  const callsShown = isLine(ctx);
  const where = and(
    before && sql`(at_time,kind,id) < (${before[0]}::timestamptz,${before[1]}::text,${before[2]}::uuid)`,
    q.from ? sql`at_time >= (${q.from}::date::timestamp at time zone ${zone})` : undefined,
    q.to ? sql`at_time < ((${q.to}::date + 1)::timestamp at time zone ${zone})` : undefined,
    q.person ? timelinePerson(q.person, orgId) : undefined,
    q.owner ? sql`(owner = ${q.owner}::uuid or assignee = ${q.owner}::uuid)` : undefined,
    q.channel ? sql`channel = ${q.channel}` : undefined,
    q.kind ? sql`kind = ${q.kind}` : undefined,
    q.outcome ? sql`outcome = ${q.outcome}` : undefined,
  );
  const [result, { groups, identityCounts, sources }, members, staff] = await Promise.all([
    withActor(ctx.actor, (tx) =>
      tx.execute<Row>(sql`
      with ${access.ticketRefs}, direct_calls as not materialized (
        select call_id, user_id, ticket_id, staff_user_id, started_on, status, outcome, client_number, direction, duration_s
        from hdh_calls where org_id = ${orgId}::uuid and ${callsShown}::boolean
      ), unbound_calls as not materialized (
        select call_id, user_id, ticket_id, staff_user_id, started_on, status, outcome, client_number, direction, duration_s
        from hdh_calls where ${access.verify}::boolean and org_id is null and user_id is null
          and ticket_id in (select ticket_id from org_tickets)
      ), phone_log as not materialized (
        select * from direct_calls union all select * from unbound_calls
      ), phone_page as (
        (select * from direct_calls order by started_on desc fetch first ${size+1} rows with ties)
        union all
        (select * from unbound_calls order by started_on desc fetch first ${size+1} rows with ties)
      ), ${access.sources}, visible as materialized (
        select * from events where ${where ?? sql`true`}
        order by at_time desc, kind desc, id desc limit ${size + 1}
      )
      select kind, id, to_char(at_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') stamp,
             person, owner, channel, status, outcome, number, title, contact_id "contactId", task_id "taskId",
             goal, due, phone, direction, duration, initial_due "initialDue", reason, assignee,
             check_info.revision, coalesce(check_info.confirmed,false) confirmed
        from visible left join lateral (
          select case when ${access.verify}::boolean and p.status in ('ended','missed') and p.client_number is not null
                   and p.outcome is distinct from 'not_client' and (p.ticket_id is null or visible.ticket_id is not null)
                 then ${callRevision} end revision, p.identity_checked_on is not null confirmed
            from hdh_calls p where visible.kind = 'call' and p.call_id = visible.id
        ) check_info on true
       order by at_time desc, kind desc, id desc
    `),
    ),
    // Справочники одной организации читаем под тем же сотрудником, занимая одно соединение вместо трёх.
    withActor(ctx.actor, async (tx) => ({
      groups: await groupsOfOrgInTx(tx, orgId),
      identityCounts: await identityCountsInTx(tx, orgId),
      sources: await ticketSourcesInTx(tx, orgId, new Date()),
    })),
    pageMembersForStaff(ctx, orgId, { q: q.memberQuery, limit: 200 }),
    access.directory ?? listStaffDirectory(ctx),
  ]);
  const page = result.rows.slice(0, size);
  const last = page.at(-1);
  const ids = page.flatMap((r) => [r.person, r.owner, r.assignee].filter((id): id is string => !!id));
  const names = await namesOf(ctx.actor, [...new Set(ids)]);
  const people = members.members.map(({ userId, name }) => [userId, name] as const);
  if (selected && !people.some(([id]) => id === selected.userId)) people.push([selected.userId, selected.name]);
  return {
    groups,
    identityCounts,
    sources,
    callsShown,
    people,
    candidates: access.verify
      ? members.members
          .filter((m) => m.state === 'active')
          .map((m) => [m.userId, m.email ? m.name + ' · ' + m.email : m.name + ' · ' + m.userId.slice(-8)] as const)
      : [],
    morePeople: !!members.next,
    filters: q,
    channels: TICKET_SOURCES,
    owners: staff.map(({ userId, name }) => [userId, name] as const),
    kinds: kinds.filter(
      (kind) => kind === 'ticket' || (kind === 'call' ? callsShown : kind === 'care' ? access.care : access.cc),
    ),
    outcomes: [
      ...new Set([...(callsShown ? ['ticket', 'not_client', 'missed'] : []), ...(access.cc ? [...outcomes, ...attempts] : [])]),
    ],
    rows: page.map((r) => ({
      ...r,
      due: r.due ? new Date(r.due) : null,
      initialDue: r.initialDue ? new Date(r.initialDue) : null,
      number: r.number ? Number(r.number) : null,
      phone: maskedNumber(r.phone),
      personName: r.person ? names.get(r.person) : undefined,
      ownerName: r.owner ? names.get(r.owner) : undefined,
      assigneeName: r.assignee ? names.get(r.assignee) : undefined,
    })),
    next: last && result.rows.length > size ? [last.stamp, last.kind, last.id].join('~') : undefined,
  };
}

export type OrgTimeline = NonNullable<Awaited<ReturnType<typeof orgTimeline>>>;
