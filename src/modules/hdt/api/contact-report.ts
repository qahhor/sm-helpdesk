import 'server-only';
import { and, desc, eq, gte, inArray, lt } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { contactTotals } from '../contact-totals';
import { auditAsStaff } from '../core/metrics';
import { invalid, stateSchema } from '../contacts';
import { contactEvents, contacts, contactTasks, contactReviews } from '../schema';
import { HdtError } from '../error';
import { allowedOrgs, contactAccess } from './contacts';

const filter = z.strictObject({ from: z.iso.date(), to: z.iso.date(), orgId: z.uuid().optional(), ownerId: z.uuid().optional() });

export async function contactReport(ctx: StaffContext, input: unknown) {
  const access = await contactAccess(ctx);
  if (!access.manager) throw new HdtError('forbidden');
  const parsed = filter.safeParse(input);
  if (!parsed.success) invalid();
  const { from, to, orgId, ownerId } = parsed.data;
  const start = new Date(from + 'T00:00:00+05:00');
  const end = new Date(+new Date(to + 'T00:00:00+05:00') + 86400000);
  if (end <= start || +end - +start > 366 * 86400000) invalid();
  return withActor(ctx.actor, async (tx) => {
    const ids = (await allowedOrgs(tx, access.pilot, orgId)).map((o) => o.orgId);
    const tasks = await tx
      .select({
        id: contactTasks.taskId,
        orgId: contactTasks.orgId,
        status: contactTasks.status,
        initialDueOn: contactTasks.initialDueOn,
        finishedOn: contactTasks.finishedOn,
        ownerId: contactTasks.ownerId,
      })
      .from(contactTasks)
      .where(
        and(
          inArray(contactTasks.orgId, ids),
          gte(contactTasks.initialDueOn, start),
          lt(contactTasks.initialDueOn, end),
          ownerId ? eq(contactTasks.ownerId, ownerId) : undefined,
        ),
      )
      .orderBy(desc(contactTasks.initialDueOn));
    const phone = await tx
      .select({
        id: contacts.contactId,
        orgId: contacts.orgId,
        callId: contacts.callId,
        outcome: contacts.outcome,
        answers: contacts.answers,
        at: contacts.startedOn,
      })
      .from(contacts)
      .where(
        and(
          inArray(contacts.orgId, ids),
          eq(contacts.channel, 'phone'),
          eq(contacts.status, 'closed'),
          gte(contacts.startedOn, start),
          lt(contacts.startedOn, end),
          ownerId ? eq(contacts.ownerId, ownerId) : undefined,
        ),
      );
    const attempts = await tx
      .select({
        id: contactEvents.objectId,
        orgId: contactEvents.orgId,
        at: contactEvents.createdOn,
        details: contactEvents.details,
      })
      .from(contactEvents)
      .where(
        and(
          inArray(contactEvents.orgId, ids),
          eq(contactEvents.eventKind, 'attempt'),
          gte(contactEvents.createdOn, start),
          lt(contactEvents.createdOn, end),
          ownerId ? eq(contactEvents.actorId, ownerId) : undefined,
        ),
      );
    const calls = [
      ...phone
        .filter((c) => stateSchema.parse(c.answers).direction === 'out')
        .map((c) => ({
          id: c.id,
          orgId: c.orgId,
          kind: 'id',
          at: c.at,
          verified: Boolean(c.callId),
          reached: stateSchema.parse(c.answers).checked.includes('identity') && !['missed', 'wrong'].includes(c.outcome ?? ''),
        })),
      ...attempts.flatMap((a) =>
        (a.details as { outcome: string }).outcome === 'failed'
          ? []
          : [{ id: a.id, orgId: a.orgId, kind: 'taskId', at: a.at, verified: false, reached: false }],
      ),
    ].sort((a, b) => +b.at - +a.at);
    const reviews = await tx
      .selectDistinctOn([contactReviews.contactId, contactReviews.agentId], {
        id: contacts.contactId,
        orgId: contacts.orgId,
        agentId: contactReviews.agentId,
        at: contacts.endedOn,
        channel: contacts.channel,
        score: contactReviews.score,
        status: contactReviews.status,
        critical: contactReviews.isCritical,
      })
      .from(contacts)
      .innerJoin(contactReviews, and(eq(contactReviews.contactId, contacts.contactId), eq(contactReviews.orgId, contacts.orgId)))
      .where(
        and(
          inArray(contacts.orgId, ids),
          gte(contacts.endedOn, start),
          lt(contacts.endedOn, end),
          ownerId ? eq(contactReviews.agentId, ownerId) : undefined,
        ),
      )
      .orderBy(contactReviews.contactId, contactReviews.agentId, desc(contactReviews.version));
    return { tasks, calls, reviews, totals: contactTotals(tasks, calls, reviews) };
  });
}

/** Выгрузка содержит только идентификаторы, коды, сроки и числа. Текстов и телефонов нет. */
export async function exportContacts(ctx: StaffContext, input: unknown) {
  const data = await contactReport(ctx, input);
  const filters = filter.parse(input);
  const rows = [
    ...data.tasks.map((t) => ['task', t.id, t.orgId, t.ownerId, t.initialDueOn.toISOString(), t.status, null]),
    ...data.calls.map((c) => [
      'call',
      c.id,
      c.orgId,
      null,
      c.at.toISOString(),
      c.verified ? 'verified' : 'manual',
      Number(c.reached),
    ]),
    ...data.reviews.map((r) => ['review', r.id, r.orgId, r.agentId, r.at?.toISOString(), r.status, r.score]),
  ];
  await auditAsStaff(ctx.actor, {
    action: 'metrics.exported',
    objectType: 'metrics',
    diff: { report: 'cc1', ...filters, rows: rows.length, truncated: false },
  });
  const cell = (v: string | number | null | undefined) => {
    const raw = String(v ?? '');
    return '"' + (/^[=+@-]/.test(raw) ? "'" : '') + raw.replaceAll('"', '""') + '"';
  };
  return ['kind,id,org_id,actor_id,time,status,value', ...rows.map((row) => row.map(cell).join(','))].join('\r\n');
}
