import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { StaffContext } from '@/modules/hdc/api';
import { getOrganization } from '@/modules/hdu/api';
import { HdtError, isHdtError } from '../error';
import { canSeeCare } from './client-care';
import { contactAccess } from './contacts';
import { pilotOrgIds } from './metrics/pilot';

// КЛ-02. Часть общего запроса для hdh. Все связи, в том числе со звонком и заданием,
// проверяются в одном снимке БД под актором сотрудника. Лента не читает заметки и ответы.
export async function timelineSources(ctx: StaffContext, raw: unknown, firstPage?: number) {
  const id = z.uuid().safeParse(raw);
  if (!id.success) throw new HdtError('invalid_input');
  const org = await getOrganization(ctx, id.data);
  if (!org || org.kind !== 'client') return null;
  const orgId = org.orgId;
  const active = org.state === 'active';
  const access = active
    ? await contactAccess(ctx).catch((error) => {
        if (isHdtError(error) && error.code === 'forbidden') return null;
        throw error;
      })
    : null;
  const cc = !!access?.pilot.includes(orgId);
  const care = access
    ? access.careIds.includes(orgId)
    : active && (await canSeeCare(ctx)) && (await pilotOrgIds()).includes(orgId);
  // На первом экране достаточно N последних строк каждого источника. Для отборов и
  // курсора граница применяется только после WHERE. Справочные связи не ограничиваем.
  const limit = z.int().min(1).max(100).optional().parse(firstPage);
  const tickets = limit
    ? sql`(select * from hdt_tickets where org_id = ${orgId}::uuid order by created_on desc, ticket_id desc limit ${limit})`
    : sql`(select * from hdt_tickets where org_id = ${orgId}::uuid)`;
  // В phone_page обе части ограничены по времени с равными датами на границе. Связи и фильтры читают полную ленту.
  const calls = limit ? sql`(select * from phone_page order by started_on desc, call_id desc limit ${limit})` : sql`phone_log`;
  const chats = limit
    ? sql`(select * from conversations where call_id is null order by started_on desc, contact_id desc limit ${limit})`
    : sql`conversations`;

  // Звонки передаёт hdh в phone_log. Контакт с call_id выводится только в строке
  // звонка по фактическому времени АТС. Подзапрос задания не размножает эту строку.
  // Один набор ссылок для связей ленты и проверки неопознанных звонков. Заголовки нужны только на странице.
  const ticketRefs = sql`org_tickets as materialized (
    select ticket_id, number, author_id from hdt_tickets where org_id = ${orgId}::uuid
  )`;
  const sources = sql`
    work as materialized (
      select task_id, contact_id, due_on, initial_due_on, created_on, owner_id, goal, status, result, campaign_id, person_id, action_only, origin_id
        from hdt_contact_tasks where org_id = ${orgId}::uuid and ${cc}::boolean
    ),
    conversations as materialized (
      select c.contact_id, c.call_id, c.ticket_id, c.owner_id, c.goal, c.channel, c.started_on,
             c.outcome, c.status, coalesce(
               (select w.task_id from work w where w.task_id = (c.answers->>'taskId')::uuid),
               (select w.task_id from work w where w.contact_id = c.contact_id
                 order by w.created_on desc, w.task_id desc limit 1)
             ) as task_id
        from hdt_contacts c where c.org_id = ${orgId}::uuid and ${cc}::boolean
    ),
    events as (
      select 'ticket'::text kind, t.ticket_id id, t.created_on at_time, t.author_id person, t.assignee_id owner,
             t.source channel, t.status, null::text outcome, t.ticket_id, t.number, t.title,
             null::uuid contact_id, null::uuid task_id, null::text goal, null::timestamptz due,
             null::text phone, null::text direction, null::int duration,
             null::timestamptz initial_due, null::text reason, null::uuid assignee
        from ${tickets} t
      union all
      select 'call', p.call_id, p.started_on, p.user_id, coalesce(c.owner_id,p.staff_user_id),
             'phone', p.status, coalesce(c.outcome,p.outcome,case when p.status = 'missed' then 'missed' end),
             t.ticket_id, t.number, null, c.contact_id, c.task_id, c.goal, null,
             p.client_number, p.direction, p.duration_s, null, null, null
        from ${calls} p left join conversations c on c.call_id = p.call_id
        left join org_tickets t on t.ticket_id = coalesce(p.ticket_id,c.ticket_id)
      union all
      select 'contact', c.contact_id, c.started_on, coalesce(w.person_id,t.author_id), c.owner_id,
             c.channel, c.status, c.outcome, t.ticket_id, t.number, null,
             c.contact_id, c.task_id, c.goal, null, null, null, null, null, null, null
        from ${chats} c left join org_tickets t on t.ticket_id = c.ticket_id
        left join work w on w.task_id=c.task_id
       where c.call_id is null
      union all
      select case when w.contact_id is not null and (w.status = 'scheduled' or w.campaign_id is null and w.result is null)
                  then 'promise' else 'task' end,
             w.task_id, w.created_on, coalesce(w.person_id,p.user_id,t.author_id), w.owner_id, case when w.action_only then c.channel else 'phone' end, w.status,
             w.result, t.ticket_id, t.number, null, c.contact_id, w.task_id, w.goal, w.due_on, null, null, null,
             w.initial_due_on, null, null
        from work w left join conversations c on c.contact_id = coalesce(w.origin_id,w.contact_id)
        left join lateral (select user_id, ticket_id from phone_log where call_id=c.call_id limit 1) p on true
        left join org_tickets t on t.ticket_id = coalesce(c.ticket_id,p.ticket_id)
      union all
      select e.event_kind, e.event_id, e.created_on, coalesce(w.person_id,p.user_id,t.author_id), e.actor_id,
             coalesce(c.channel,'phone'), null, e.details->>'outcome', t.ticket_id, t.number, null,
             c.contact_id, coalesce(w.task_id,c.task_id), coalesce(w.goal,c.goal),
             (e.details->>'due')::timestamptz, null, null, null, null,
             case when e.event_kind in ('attempt','reschedule','cancel','fulfil') then e.details->>'reason' end,
             (e.details->>'ownerId')::uuid
        from hdt_contact_events e
        left join work w on w.task_id = case when e.event_kind in ('transfer','finish')
          then (e.details->>'taskId')::uuid else e.object_id end
        left join conversations c on c.contact_id = case when e.event_kind in ('transfer','finish')
          then e.object_id else w.contact_id end
        left join lateral (select user_id, ticket_id from phone_log where call_id=c.call_id limit 1) p on true
        left join org_tickets t on t.ticket_id = coalesce(c.ticket_id,p.ticket_id)
       where e.org_id = ${orgId}::uuid and ${cc}::boolean
         and e.event_kind in ('transfer','attempt','claim','assign','reschedule','cancel','dial','finish','setPerson','fulfil')
         and (w.task_id is not null or c.contact_id is not null)
         and (e.event_kind <> 'finish' or w.task_id is not null or c.task_id is not null)
      union all
      select 'care', k.case_id, k.detected_on, null, k.owner_id, null, k.status, null,
             null, null, null, linked.contact_id, null, null,
             case when k.closed_on is null then least(k.next_due_on,case when k.contacted_on is null then k.contact_due_on end) end,
             null, null, null, null, null, null
        from hdt_care_cases k
        left join lateral (
          select c.contact_id from hdt_care_events r
          join hdt_contact_events e on e.org_id=r.org_id and e.command_id=r.command_id and e.actor_id=r.actor_id
          join conversations c on c.contact_id=e.object_id
          where ${cc}::boolean and r.org_id=k.org_id and r.case_id=k.case_id and e.event_kind='finish'
            and e.details->>'caseId'=k.case_id::text
          order by r.event_on desc,r.event_id desc limit 1
        ) linked on true
        where k.org_id = ${orgId}::uuid and ${care}::boolean
    )
  `;
  return { ticketRefs, sources, cc, care, verify: cc && !!access?.team, directory: access?.team ? access.names : undefined };
}

/** Неопознанный звонок можно проверять только из уже связанного обращения этой организации. */
export function timelineTicket(orgId: string) {
  return sql`select ticket_id from hdt_tickets where org_id = ${z.uuid().parse(orgId)}::uuid`;
}

export function timelinePerson(person: string, orgId: string) {
  return sql`(person = ${person}::uuid or (kind = 'ticket' and exists (
    select 1 from hdt_ticket_watchers w where w.org_id = ${orgId}::uuid
      and w.ticket_id = events.ticket_id and w.user_id = ${person}::uuid
  )))`;
}
