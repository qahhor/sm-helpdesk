import 'server-only';
import { and, asc, desc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { listActiveModules, moduleCodesTx } from '@/modules/hdr/api';
import { namesOf, type StaffContext } from '@/modules/hdu/api';
import { liveConditions, soonTicketIdsTx } from '../core/agent-queues';
import { counters, count, FINISHED_ON, finishedWhere, firstResponseDecided, inPeriod, resolutionDecided } from '../core/metrics';
import { firstResponseBreach, resolutionBreach } from '../core/sla';
import { trendBucketsTx } from '../core/trend';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { channelOfSource, TICKET_CHANNELS } from '../metrics-util';
import { PRIORITIES, TICKET_SOURCES } from '../pref';
import { tickets } from '../schema';
import { comparison, previousDays } from '../service-review';
import { canSeeBreakdown, metricsLineOf, periodInput, resolvePeriod, withoutProblemsOf } from './metrics/shared';

export { percentageChange } from '../service-review';

export async function supportCases(ctx: StaffContext, input: unknown, now = new Date()) {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const args = parseInput(reviewInput, input);
  const { period } = await resolvePeriod(ctx, args, now);
  const rows = await withActor(ctx.actor, (tx) => tx.select({
    moduleId: tickets.moduleId, type: tickets.type, total: count(),
  }).from(tickets).where(inPeriod({ ...period, line: 'support', withoutProblems: withoutProblemsOf(args) }))
    .groupBy(tickets.moduleId, tickets.type).orderBy(desc(count()), tickets.type, tickets.moduleId));
  const modules = new Map((await listActiveModules(ctx.actor, args.locale)).map((r) => [r.moduleId, r.name]));
  return rows.map((row) => ({ ...row, module: row.moduleId ? modules.get(row.moduleId) : null }));
}

export const reviewMetrics = ['response', 'resolution', 'rating'] as const;
export const reviewGroups = ['module', 'channel', 'priority'] as const;
export const liveKeys = ['unassigned', 'waiting', 'soon', 'breached'] as const;
const reviewInput = periodInput.extend({
  metric: z.enum(reviewMetrics).default('resolution'),
  by: z.enum(reviewGroups).default('module'),
  group: z.union([z.uuid(), z.enum(TICKET_CHANNELS), z.enum(PRIORITIES), z.literal('none')]).optional(),
  live: z.enum(liveKeys).optional(),
  pending: z.literal('on').optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  locale: z.enum(['ru', 'uz', 'en']).default('ru'),
});

const pageSize = 10;
export type ServiceReview = Awaited<ReturnType<typeof serviceReview>>;

// Группы и список отклонений должны точно сходиться со сводкой, включая ещё не наступившие сроки.
export async function serviceReview(ctx: StaffContext, input: unknown, now = new Date()) {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const args = parseInput(reviewInput, input);
  const { period, config } = await resolvePeriod(ctx, args, now);
  const zone = config.calendar.timeZone;
  const { metric, by, group, page, live, locale } = args;
  const line = metricsLineOf(ctx, args);
  const filters = { line, withoutProblems: withoutProblemsOf(args) };
  const range = { ...period, ...filters };
  const previous = comparison(period, zone, now);
  const unit = period.days <= 31 ? 'day' : 'week';
  const bucket = (column: typeof tickets.createdOn | typeof FINISHED_ON) =>
    sql<string>`to_char(date_trunc(${unit}, ${column} at time zone ${zone}), 'YYYY-MM-DD')`;
  const first = metric === 'response';
  const c = counters(now);
  const pairs = {
    response: { total: c.firstResponseTotal, ok: c.firstResponseOk },
    resolution: { total: c.resolutionTotal, ok: c.resolutionOk },
    rating: { total: c.rated, ok: c.csatHigh },
  };
  const channel = sql<string>`case ${tickets.source} ${sql.join(TICKET_SOURCES.map((source) =>
    sql`when ${source} then ${channelOfSource(source)}::text`), sql` `)} end`;
  const key = { channel, priority: sql<string>`${tickets.priority}`, module: sql<string>`coalesce(${tickets.moduleId}::text, 'none')` }[by];
  const failed = {
    response: and(firstResponseDecided(now), isNotNull(firstResponseBreach(now))),
    resolution: and(resolutionDecided(now), isNotNull(resolutionBreach(now))),
    rating: lt(tickets.csatScore, 4),
  };
  const pending = count(and(lt(tickets.csatScore, 4), isNull(tickets.csatReviewedOn)));
  const reviewed = and(inPeriod(range), failed[metric], metric === 'rating' && args.pending ? isNull(tickets.csatReviewedOn) : undefined, group ? eq(key, group) : undefined);
  const data = await withActor(ctx.actor, async (tx) => {
    const conditions = liveConditions(ctx.actor, await soonTicketIdsTx(tx, ctx.actor, config, now));
    const [ratings] = await tx.select({
      high: c.csatHigh, total: c.rated, pending,
      one: count(eq(tickets.csatScore, 1)), two: count(eq(tickets.csatScore, 2)), three: count(eq(tickets.csatScore, 3)),
      four: count(eq(tickets.csatScore, 4)), five: count(eq(tickets.csatScore, 5)),
    }).from(tickets).where(inPeriod(range));
    const groups = await tx.select({ key, pending, ...pairs[metric] }).from(tickets).where(inPeriod(range)).groupBy(sql`1`);
    groups.sort((a, b) => (b.total - b.ok) - (a.total - a.ok) || b.total - a.total || a.key.localeCompare(b.key));
    const [prior] = previous ? await tx.select(c).from(tickets).where(inPeriod({ ...previous, ...filters })) : [];
    const [current] = await tx.select({ unassigned: count(conditions.unassigned), waiting: count(conditions.waiting),
      soon: count(conditions.soon), breached: count(conditions.breached) }).from(tickets)
      .where(sql`${tickets.status} not in ('closed','resolved')`);
    const details = await tx.select({
      number: tickets.number, moduleId: tickets.moduleId, priority: tickets.priority, source: tickets.source,
      assigneeId: tickets.assigneeId, score: tickets.csatScore, answered: tickets.firstRespondedOn,
      firstDue: tickets.firstResponseDueOn, resolved: tickets.resolvedOn, resolveDue: tickets.resolutionDueOn,
      waitingSince: tickets.clientWaitingSince, created: tickets.createdOn,
    }).from(tickets).where(live ? conditions[live] : reviewed)
      .orderBy(live ? asc(sql`coalesce(${tickets.clientWaitingSince},${tickets.createdOn})`) : desc(tickets.createdOn), desc(tickets.ticketId))
      .limit(pageSize + 1).offset((page - 1) * pageSize);
    const buckets = await trendBucketsTx(tx, range, unit, zone);
    const created = await tx.select({ day: bucket(tickets.createdOn), n: count() }).from(tickets).where(inPeriod(range)).groupBy(sql`1`);
    const finished = await tx.select({ day: bucket(FINISHED_ON), n: count() }).from(tickets).where(finishedWhere(range)).groupBy(sql`1`);
    const incoming = new Map(created.map((r) => [r.day, r.n]));
    const outgoing = new Map(finished.map((r) => [r.day, r.n]));
    const flow = buckets.map((day) => ({ day, created: incoming.get(day) ?? 0, finished: outgoing.get(day) ?? 0 }));
    const ids = new Set(details.flatMap((r) => r.moduleId ? [r.moduleId] : []));
    if (by === 'module') for (const row of groups) if (row.key !== 'none') ids.add(row.key);
    return { current, prior, ratings: ratings!, details, flow, groups, codes: await moduleCodesTx(tx, [...ids]) };
  });
  const [names, catalog] = await Promise.all([
    namesOf(ctx.actor, data.details.flatMap((r) => r.assigneeId ? [r.assigneeId] : [])),
    listActiveModules(ctx.actor, locale),
  ]);
  const modules = new Map(catalog.map((m) => [m.moduleId, m.name]));
  const moduleName = (id: string) => modules.get(id) ?? data.codes.get(id) ?? null;
  return {
    ratings: data.ratings, pending: !!args.pending,
    by, metric, group, page, live, now, unit, previous, recent: previousDays(now, zone, 28), flow: data.flow,
    current: data.current!, more: data.details.length > pageSize,
    prior: data.prior ? {
      response: { ok: data.prior.firstResponseOk, total: data.prior.firstResponseTotal },
      resolution: { ok: data.prior.resolutionOk, total: data.prior.resolutionTotal },
      rating: { ok: data.prior.csatHigh, total: data.prior.rated },
    } : null,
    groups: data.groups.map((r) => ({ ...r, module: by === 'module' ? moduleName(r.key) : null })),
    details: data.details.slice(0, pageSize).map((r) => ({
      ...r, module: r.moduleId ? moduleName(r.moduleId) : null, channel: channelOfSource(r.source),
      owner: r.assigneeId ? names.get(r.assigneeId) : null,
      due: live ? (r.answered ? r.resolveDue : r.firstDue) : first ? r.firstDue : r.resolveDue,
      actual: first ? r.answered : r.resolved,
    })),
  };
}
