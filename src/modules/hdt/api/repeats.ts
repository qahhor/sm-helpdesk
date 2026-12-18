import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { writeAudit, type StaffContext } from '@/modules/hdc/api';
import { verifiedAuthor } from '@/modules/hdu/api/repeat-authors';
import { listModuleOptions } from '@/modules/hdr/api';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { repeatTotals } from '../repeats';
import { previousDays } from '../service-review';
import { canReviewCsat, canSeeBreakdown, METRICS_ROW_CAP, periodInput, resolvePeriod, withoutProblemsOf } from './metrics/shared';

const decision = z.strictObject({ ticket: z.uuid(), next: z.uuid(), verdict: z.enum(['same', 'different', 'pending']) });
const filters = periodInput.extend({
  locale: z.enum(['ru','uz','en']).default('ru'),
  status: z.enum(['all', 'pending', 'same', 'different', 'reopened', 'fresh', 'unknown', 'eligible']).default('all'),
  source: z.enum(['any', 'human', 'tez']).default('any'),
  module: z.union([z.uuid(), z.literal('none')]).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});

type Pair = {
  solutionEvent: string; kind: string; language: string; ticket: string; number: string; next: string | null; following: string | null;
  solved: Date; started: Date | null; mature: boolean; trusted: boolean; expired: boolean;
  reopened: boolean; tez: boolean; module: string | null; credited: boolean;
  basis: 'problem' | 'related' | 'signature' | 'author'; verdict: 'pending' | 'same' | 'different';
};

// Помогло у Теза записывает переход от лица клиента. У сотрудника и массового решения есть вид исхода.
// Сначала зафиксировать первое решение за всё время и только затем отнести его к периоду.
const success = (name: 'e' | 'earlier') => {
  const event = sql.identifier(name);
  return sql`${event}.kind='status' and ${event}.payload->>'to'='resolved'
    and (${event}.payload->>'resolution' in ('solved','workaround','fixed_in_version','by_design','not_reproducible')
      or (${event}.actor_type='client' and not (${event}.payload ? 'resolution')))`;
};
const verified = sql`not a.sender_unconfirmed and ${verifiedAuthor(sql`a.org_id`,sql`a.author_id`)}`;
const candidate = sql`b.org_id=a.org_id and b.author_id=a.author_id and b.ticket_id<>a.ticket_id
  and not b.sender_unconfirmed and b.merged_into_id is null and b.queue<>'sales'
  and b.created_on > a.solved and b.created_on <= a.solved + interval '168 hours'`;
const basis = sql`case when a.known_problem_id=b.known_problem_id then 'problem'
  when b.related_ticket_id=a.ticket_id or a.related_ticket_id=b.ticket_id then 'related'
  when nullif(a.error_signature,'')=b.error_signature then 'signature' else 'author' end`;
const first = sql`select distinct on (e.ticket_id) e.ticket_id, e.event_id solution_event, e.created_on solved, e.actor_type='client' tez
    from hdt_ticket_events e where ${success('e')}`;
const order = sql`order by e.ticket_id,e.created_on,e.event_id`;
const size = 10;

// Один набор исходов для сводки и анализа знаний. Фильтровать статью можно только после
// определения ближайшего подтверждённого решения во всей выборке.
export async function repeatOrigins(ctx: StaffContext, input: unknown, now: Date, includePrior = false) {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const args = parseInput(filters, input);
  const { period, config } = await resolvePeriod(ctx, args, now);
  const at = sql`${now.toISOString()}::timestamptz`;
  const recent = previousDays(new Date(+now - 168 * 3600_000), config.calendar.timeZone, 28);
  const prior = previousDays(period.from, config.calendar.timeZone, period.days);
  const compare = includePrior && +period.to <= +now - 168 * 3600_000 && +prior.from > +now - 97 * 86400_000;
  const data = await withActor(ctx.actor, async (tx) => {
    const { rows } = await tx.execute<Pair>(sql`
      with first_solution as (
        ${first}
        and e.created_on >= ${(compare ? prior : period).from.toISOString()}::timestamptz
        and e.created_on < ${period.to.toISOString()}::timestamptz + interval '168 hours'
        and e.created_on <= ${at}
        and not exists (
          select from hdt_ticket_events earlier
          where earlier.ticket_id=e.ticket_id and earlier.created_on < ${(compare ? prior : period).from.toISOString()}::timestamptz
            and ${success('earlier')}
        ) ${order}
      ), origins as (
        select t.ticket_id,t.org_id,t.author_id,t.sender_unconfirmed,t.number,t.module_id,t.error_signature,t.type,t.locale,
          t.known_problem_id,t.related_ticket_id,f.solved,f.tez,f.solution_event
        from first_solution f join hdt_tickets t using(ticket_id)
        where f.solved < ${period.to.toISOString()}::timestamptz
          and t.queue<>'sales' and t.merged_into_id is null
          ${withoutProblemsOf(args) ? sql`and t.known_problem_id is null` : sql``}
          ${args.source === 'any' ? sql`` : sql`and f.tez=${args.source === 'tez'}`}
      ), base as (
        select a.*, ${verified} trusted, a.solved + interval '168 hours' <= ${at} mature,
          a.solved + interval '2328 hours' <= ${at} expired,
          exists (select 1 from hdt_ticket_events r where r.ticket_id=a.ticket_id and r.kind='status'
            and r.payload->>'from' in ('resolved','closed') and r.payload->>'to'='in_progress'
            and r.created_on > a.solved and r.created_on <= a.solved + interval '168 hours') reopened
        from origins a
      )
      select a.ticket_id ticket, a.solution_event "solutionEvent", a.type kind, a.locale language, a.number, a.solved, a.tez, a.module_id module, a.trusted, a.mature, a.expired, a.reopened,
        b.ticket_id next,b.number following,b.created_on started, ${basis} basis, coalesce(v.verdict,'pending') verdict,
        v.verdict='same' and not exists (
          select 1 from hdt_repeat_reviews x join first_solution s on s.ticket_id=x.ticket_id
          join hdt_tickets p on p.ticket_id=s.ticket_id
          where x.next_id=b.ticket_id and x.verdict='same' and x.expires_on>${at}
            and p.merged_into_id is null and p.queue<>'sales' and not p.sender_unconfirmed
            and (s.solved,s.ticket_id)>(a.solved,a.ticket_id)
        ) credited
      from base a
      left join hdt_tickets b on a.trusted and a.mature and not a.expired and ${candidate}
        ${withoutProblemsOf(args) ? sql`and b.known_problem_id is null` : sql``}
      left join hdt_repeat_reviews v on v.ticket_id=a.ticket_id and v.next_id=b.ticket_id and v.expires_on>${at}
      order by a.solved desc, a.ticket_id, b.created_on, b.ticket_id limit ${METRICS_ROW_CAP + 1}`);
    return { rows };
  });
  const values = new Map<string, Pair & { repeats: number; pending: number }>();
  for (const row of data.rows) {
    const item = values.get(row.ticket) ?? { ...row, repeats: 0, pending: 0 };
    if (row.credited) item.repeats++;
    if (row.next && row.verdict === 'pending') item.pending++;
    values.set(row.ticket, item);
  }
  return { args, data, origins: [...values.values()], recent, prior, period, compare, capped: data.rows.length > METRICS_ROW_CAP };
}

export async function repeatReport(ctx: StaffContext, input: unknown, now = new Date()) {
  const { args, data, origins, recent, prior, period, compare, capped } = await repeatOrigins(ctx, input, now, true);
  const current = (r: Pair) => +new Date(r.solved) >= +period.from;
  const scope = (r: Pair) => !args.module || (r.module ?? 'none') === args.module;
  const active = origins.filter(current);
  const groups = new Map<string, typeof active>();
  for (const r of active) {
    const id = r.module ?? 'none';
    const group = groups.get(id) ?? [];
    group.push(r);
    groups.set(id, group);
  }
  const modules = await listModuleOptions(ctx.actor,args.locale,[...groups.keys()].filter(id=>id!=='none'));
  const stats = repeatTotals(active.filter(scope));
  const previous = repeatTotals(origins.filter(r => !current(r) && scope(r)));
  if (capped) stats.available = false;
  const selected = data.rows.filter(r => current(r) && scope(r) && (
    args.status === 'all' || (args.status === 'eligible' && r.trusted && r.mature && !r.expired) ||
    (args.status === 'reopened' && r.mature && r.reopened) || (args.status === 'fresh' && !r.mature) ||
    (args.status === 'unknown' && r.mature && !r.trusted) ||
    (r.next && (args.status === 'same' ? r.credited : r.verdict === args.status))
  ));
  const start = (args.page - 1) * size;
  return {
    stats, capped, args, recent, prior, period, canEdit: canReviewCsat(ctx), names: new Map(modules.map(m=>[m.moduleId,m.name])),
    previous: compare && previous.available && previous.eligible>0 && stats.eligible>0 && stats.available && !stats.unknown && !previous.unknown && !stats.awaiting && !previous.awaiting ? previous : null,
    groups: [...groups].map(([id, list]) => ({ id, ...repeatTotals(list) }))
      .sort((a, b) => b.repeated - a.repeated || b.awaiting - a.awaiting || b.eligible - a.eligible),
    count: selected.length, more: selected.length > start + size, items: selected.slice(start, start + size),
  };
}

export async function decideRepeat(ctx: StaffContext, input: unknown, now = new Date()) {
  if (!canReviewCsat(ctx)) throw new HdtError('forbidden');
  const { ticket, next, verdict } = parseInput(decision, input);
  await withActor(ctx.actor, async (tx) => {
    const { rows } = await tx.execute<{ org_id: string }>(sql`
      with locked as (
        select * from hdt_tickets where ticket_id in (${ticket}::uuid,${next}::uuid) order by ticket_id for update
      ), origin as (
        select t.*, f.solved from locked t join (${first} and e.ticket_id=${ticket}::uuid ${order}) f using(ticket_id)
        where t.queue<>'sales' and t.merged_into_id is null
      ), valid as (
        select a.org_id,a.ticket_id,b.ticket_id next_id, ${basis} basis,a.solved from origin a join locked b on ${candidate}
        where ${verified} and a.solved + interval '168 hours' <= ${now.toISOString()}::timestamptz
          and a.solved + interval '2328 hours' > ${now.toISOString()}::timestamptz
      ), saved as (
        insert into hdt_repeat_reviews(ticket_id,next_id,reviewer_id,verdict,basis,expires_on)
          select ticket_id,next_id,${ctx.actor.userId},${verdict},basis,solved + interval '2328 hours' from valid
        on conflict (ticket_id,next_id) do update set reviewer_id=excluded.reviewer_id, verdict=excluded.verdict, basis=excluded.basis
        returning ticket_id
      ) select org_id from saved join valid using(ticket_id)`);
    if (!rows.length) throw new HdtError('invalid_input');
    await writeAudit(tx, { action: 'qa.repeat', objectType: 'ticket', objectId: ticket, orgId: rows[0]!.org_id, diff: { verdict } });
  });
}
