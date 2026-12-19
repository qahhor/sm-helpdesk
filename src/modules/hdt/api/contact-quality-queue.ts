import 'server-only';
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { staffRoster } from '@/modules/hdu/api/automation';
import { checks, goals, invalid, outcomes, stateSchema } from '../contacts';
import { HdtError } from '../error';
import { contactReviews, contacts, tickets } from '../schema';
import { allowedOrgs, contactAccess } from './contacts';

export const reviewStatuses = ['pending', 'published', 'disputed', 'final', 'insufficient'] as const;
export const reviewTeams = ['care', 'admin', 'agent_l1', 'agent_l2', 'sales'] as const;
const filter = z.strictObject({
  from: z.iso.date(),
  to: z.iso.date(),
  orgId: z.uuid().optional(),
  team: z.enum(reviewTeams).optional(),
  agentId: z.uuid().optional(),
  goal: z.enum(goals).optional(),
  revision: z.number().int().nonnegative().optional(),
  outcome: z.enum(outcomes).optional(),
  channel: z.enum(['phone', 'chat']).optional(),
  reviewStatus: z.enum(reviewStatuses).optional(),
  sample: z.enum(['risk', 'random']).optional(),
  size: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).max(1000000).default(0),
});

export async function qualityQueue(ctx: StaffContext, input: unknown) {
  const access = await contactAccess(ctx);
  const parsed = filter.safeParse(input);
  if (!parsed.success) invalid();
  const q = parsed.data;
  if (q.size && !access.manager) throw new HdtError('forbidden');
  const start = new Date(q.from + 'T00:00:00+05:00');
  const end = new Date(+new Date(q.to + 'T00:00:00+05:00') + 86400000);
  if (end <= start || +end - +start > 366 * 86400000) invalid();
  const roles = new Map((q.team && access.team ? await staffRoster() : access.staff).map((m) => [m.userId, m.role]));
  return withActor(ctx.actor, async (tx) => {
    const ids = (await allowedOrgs(tx, access.pilot, q.orgId)).map((o) => o.orgId);
    const revision = sql<number>`(${contacts.script}->>'revision')::integer`;
    const where = and(
      inArray(contacts.orgId, ids),
      eq(contacts.status, 'closed'),
      gte(contacts.endedOn, start),
      lt(contacts.endedOn, end),
      q.goal ? eq(contacts.goal, q.goal) : undefined,
      q.revision !== undefined ? eq(revision, q.revision) : undefined,
      q.outcome ? eq(contacts.outcome, q.outcome) : undefined,
      q.channel ? eq(contacts.channel, q.channel) : undefined,
    );
    const list = await tx
      .select({
        id: contacts.contactId,
        orgId: contacts.orgId,
        ended: contacts.endedOn,
        goal: contacts.goal,
        revision,
        outcome: contacts.outcome,
        channel: contacts.channel,
        answers: contacts.answers,
        csat: tickets.csatScore,
        related: tickets.relatedTicketId,
        repeat: sql<boolean>`exists (select 1 from hdt_contacts prior_contact
        where prior_contact.org_id = ${contacts.orgId} and prior_contact.ticket_id = ${contacts.ticketId}
        and prior_contact.ended_on <= ${contacts.startedOn} and prior_contact.contact_id <> ${contacts.contactId})`,
      })
      .from(contacts)
      .leftJoin(tickets, and(eq(tickets.orgId, contacts.orgId), eq(tickets.ticketId, contacts.ticketId)))
      .where(where)
      .orderBy(desc(contacts.endedOn), desc(contacts.contactId));
    const reviews = await tx
      .selectDistinctOn([contactReviews.contactId, contactReviews.agentId], {
        id: contactReviews.contactId,
        agentId: contactReviews.agentId,
        status: contactReviews.status,
      })
      .from(contacts)
      .innerJoin(contactReviews, and(eq(contactReviews.orgId, contacts.orgId), eq(contactReviews.contactId, contacts.contactId)))
      .where(where)
      .orderBy(contactReviews.contactId, contactReviews.agentId, desc(contactReviews.version));
    const statuses = new Map(reviews.map((r) => [r.id + r.agentId, r.status]));
    const pairs = list.flatMap(({ answers, csat, related, repeat, ...row }) => {
      const state = stateSchema.parse(answers);
      const reasons: string[] = [];
      if (csat !== null && csat <= 3) reasons.push('low');
      if (related || repeat) reasons.push('repeat');
      if (row.goal === 'complaint') reasons.push('complaint');
      if (state.reason && checks.some((k) => !state.checked.includes(k))) reasons.push('exception');
      return [...new Set(state.participants)].flatMap((agentId) => {
        if ((!access.team && ctx.actor.userId !== agentId) || (q.agentId && agentId !== q.agentId)) return [];
        if (q.team && roles.get(agentId) !== q.team) return [];
        const status = statuses.get(row.id + agentId) ?? 'pending';
        return [{ ...row, agentId, status, reasons }];
      });
    });
    // Состав выборки фиксирован для периода и не меняется от публикации или листания.
    const bucket = (risk: boolean) => {
      let rows = pairs.filter((r) => Boolean(r.reasons.length) === risk);
      if (q.size) {
        const counts = new Map<string, number>();
        const limit = q.size;
        rows = rows
          .map((row) => ({
            row,
            rank: createHash('sha256').update([q.from, q.to, row.id, row.agentId].join('/')).digest('hex'),
          }))
          .sort((a, b) => a.rank.localeCompare(b.rank))
          .flatMap(({ row }) => {
            const key = row.channel + row.agentId;
            const n = (counts.get(key) ?? 0) + 1;
            counts.set(key, n);
            return n <= limit ? [row] : [];
          });
      }
      const reviewed = rows.filter((r) => r.status === 'published' || r.status === 'final').length;
      const insufficient = rows.filter((r) => r.status === 'insufficient').length;
      return { rows, coverage: { total: rows.length, reviewed, insufficient } };
    };
    const risk = bucket(true);
    const random = bucket(false);
    const rows = [...(q.sample === 'random' ? [] : risk.rows), ...(q.sample === 'risk' ? [] : random.rows)].filter(
      (r) => !q.reviewStatus || r.status === q.reviewStatus,
    );
    return {
      risk: risk.coverage,
      random: random.coverage,
      rows: rows.slice(q.offset, q.offset + 50),
      more: rows.length > q.offset + 50,
    };
  });
}
