import 'server-only';
import { and, desc, eq, gte, inArray, lt, isNotNull, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { defaultChecklist, type Checklist } from '@/modules/hdr/api/contact-scripts';
import { compareContacts, contactTotals, percent } from '../contact-totals';
import { auditAsStaff } from '../core/metrics';
import { invalid, stateSchema, opening, closing } from '../contacts';
import { campaigns as catalog, contactEvents, contacts, contactTasks, contactReviews } from '../schema';
import { HdtError } from '../error';
import { allowedOrgs, contactAccess, visibleCampaign } from './contacts';

const filter = z.strictObject({ from: z.iso.date(), to: z.iso.date(), orgId: z.uuid().optional(), ownerId: z.uuid().optional(), campaignId: z.uuid().optional() });

export async function contactReport(ctx: StaffContext, input: unknown) {
  const access = await contactAccess(ctx);
  if (!access.manager) throw new HdtError('forbidden');
  const parsed = filter.safeParse(input);
  if (!parsed.success) invalid();
  const { from, to, orgId, ownerId, campaignId } = parsed.data;
  const start = new Date(from + 'T00:00:00+05:00');
  const end = new Date(+new Date(to + 'T00:00:00+05:00') + 86400000);
  if (end <= start || +end - +start > 366 * 86400000) invalid();
  return withActor(ctx.actor, async (tx) => {
    const visible = (await allowedOrgs(tx, access.pilot)).map(o => o.orgId);
    if (orgId && !visible.includes(orgId)) throw new HdtError('not_found');
    const ids = orgId ? [orgId] : visible;
    const choices = await tx.select({id:catalog.campaignId, name:catalog.name, status:catalog.status})
      .from(catalog).where(visibleCampaign(visible)).orderBy(desc(catalog.createdOn),desc(catalog.campaignId));
    if (campaignId && !choices.some(row => row.id === campaignId)) throw new HdtError('not_found');
    const selected = campaignId ? eq(contactTasks.campaignId, campaignId) : undefined;
    // Срок задания может быть вне периода звонка. Связываем записи по заданию и организации.
    const taskLink = and(eq(contactTasks.orgId,contacts.orgId),
      sql`${contactTasks.taskId}=nullif(${contacts.answers}->>'taskId','')::uuid`);
    const promisedInCampaign = campaignId ? or(selected, inArray(contactEvents.objectId,
      tx.select({id:contacts.contactId}).from(contacts).innerJoin(contactTasks,taskLink)
        .where(and(eq(contacts.orgId,contactEvents.orgId),selected)))) : undefined;
    const tasks = await tx
      .select({
        id: contactTasks.taskId,
        orgId: contactTasks.orgId,
        status: contactTasks.status,
        campaignId: contactTasks.campaignId,
        initialDueOn: contactTasks.initialDueOn,
        finishedOn: contactTasks.finishedOn,
        ownerId: contactTasks.ownerId,
      })
      .from(contactTasks)
      .where(
        and(
          inArray(contactTasks.orgId, ids),
          selected, eq(contactTasks.actionOnly,false),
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
        callId: contacts.callId, campaignId: contactTasks.campaignId,
        actorId: contacts.ownerId,
        outcome: contacts.outcome,
        answers: contacts.answers,
        at: contacts.startedOn,
      })
      .from(contacts).leftJoin(contactTasks,taskLink)
      .where(
        and(
          inArray(contacts.orgId, ids),
          selected, eq(contacts.channel, 'phone'),
          or(eq(contacts.status, 'closed'), isNotNull(contacts.callId)),
          gte(contacts.startedOn, start),
          lt(contacts.startedOn, end),
          ownerId ? eq(contacts.ownerId, ownerId) : undefined,
        ),
      );
    const attempts = await tx
      .select({
        id: contactEvents.objectId,
        eventId: contactEvents.eventId,
        actorId: contactEvents.actorId,
        orgId: contactEvents.orgId,
        at: contactEvents.createdOn,
        details: contactEvents.details, campaignId: contactTasks.campaignId,
      })
      .from(contactEvents).leftJoin(contactTasks, and(eq(contactEvents.objectId,contactTasks.taskId),eq(contactEvents.orgId,contactTasks.orgId)))
      .where(
        and(
          inArray(contactEvents.orgId, ids),
          selected, inArray(contactEvents.eventKind, ['attempt', 'dial_failed']),
          gte(contactEvents.createdOn, start),
          lt(contactEvents.createdOn, end),
          ownerId ? eq(contactEvents.actorId, ownerId) : undefined,
        ),
      );
    const exceptions = attempts.flatMap((a) => {
      const outcome = (a.details as { outcome: string }).outcome;
      return outcome === 'failed' || outcome === 'uncertain' ? [{ id: a.id, eventId: a.eventId, actorId: a.actorId, orgId: a.orgId, at: a.at, outcome }] : [];
    });
    const campaignOrgs = new Map(tasks.filter((t) => t.campaignId).map((t) => [t.id, t.orgId]));
    const organizations = new Set(campaignOrgs.values());
    const contacted = new Set<string>();
    const calls = [
      ...phone
        .filter((c) => stateSchema.parse(c.answers).direction === 'out')
        .map((c) => {
          const state = stateSchema.parse(c.answers);
          const reached = state.checked.includes('identity') && !['missed', 'wrong', 'spam'].includes(c.outcome ?? '');
          if (reached && state.taskId && campaignOrgs.get(state.taskId) === c.orgId) contacted.add(c.orgId);
          return {
            id: c.id,
            orgId: c.orgId,
            kind: 'id', campaignId: c.campaignId,
            eventId: null,
            actorId: c.actorId,
            at: c.at,
            verified: Boolean(c.callId),
            reached,
          };
        }),
      ...attempts.flatMap((a) =>
        ['failed', 'uncertain'].includes((a.details as { outcome: string }).outcome)
          ? []
          : [{ id: a.id, eventId: a.eventId, actorId: a.actorId, orgId: a.orgId, kind: 'taskId', campaignId: a.campaignId, at: a.at, verified: false, reached: false }],
      ),
    ].sort((a, b) => +b.at - +a.at);
    const reviews = await tx
      .selectDistinctOn([contactReviews.contactId, contactReviews.agentId], {
        id: contacts.contactId,
        orgId: contacts.orgId,
        agentId: contactReviews.agentId,
        at: contacts.endedOn,
        channel: contacts.channel, campaignId: contactTasks.campaignId,
        score: contactReviews.score,
        status: contactReviews.status,
        critical: contactReviews.isCritical,
      })
      .from(contacts)
      .leftJoin(contactTasks,taskLink)
      .innerJoin(contactReviews, and(eq(contactReviews.contactId, contacts.contactId), eq(contactReviews.orgId, contacts.orgId)))
      .where(
        and(
          inArray(contacts.orgId, ids),
          selected, gte(contacts.endedOn, start),
          lt(contacts.endedOn, end),
          ownerId ? eq(contactReviews.agentId, ownerId) : undefined,
        ),
      )
      .orderBy(contactReviews.contactId, contactReviews.agentId, desc(contactReviews.version));
    // Для чек-листов период определяется окончанием. При передаче у каждого участника своя пара для оценки.
    const closed = await tx
      .select({
        id: contacts.contactId,
        orgId: contacts.orgId,
        owner: contacts.ownerId,
        at: contacts.endedOn,
        answers: contacts.answers,
        checklist: sql<Checklist | null>`${contacts.script}->'checklist'`,
        outcome: contacts.outcome,
      })
      .from(contacts).leftJoin(contactTasks,taskLink)
      .where(
        and(selected,inArray(contacts.orgId, ids), gte(contacts.endedOn, start), lt(contacts.endedOn, end), eq(contacts.status, 'closed')),
      );
    let pairs = 0;
    const checks = closed.flatMap((c) => {
      const state = stateSchema.parse(c.answers);
      pairs += new Set(state.participants.filter((id) => !ownerId || ownerId === id)).size;
      if (ownerId && c.owner !== ownerId) return [];
      const rules = c.checklist ?? defaultChecklist;
      const complete = (keys: readonly (keyof Checklist)[]) =>
        keys.every((k) => rules[k] === 'recommended' || state.checked.includes(k));
      return [
        {
          id: c.id,
          orgId: c.orgId,
          at: c.at,
          owner: c.owner,
          opening: complete(opening),
          closing: complete(closing),
          exception:
            !!(state.reason || state.surveySkip || Object.keys(state.skips ?? {}).length) &&
            (!complete(opening) || !complete(closing)),
        },
      ];
    });
    // Дата обещания берётся из события завершения. Перенос срока задания не переписывает историю.
    const promised = sql<string>`${contactEvents.details}->>'due'`;
    const obligations = await tx
      .select({
        id: contactEvents.objectId,
        orgId: contactEvents.orgId,
        taskId: contactTasks.taskId,
        owner: contactTasks.ownerId,
        due: promised,
        current: contactTasks.dueOn,
        finished: contactTasks.finishedOn,
        status: contactTasks.status,
      })
      .from(contactEvents)
      .innerJoin(
        contactTasks,
        and(eq(contactEvents.orgId, contactTasks.orgId), sql`${contactEvents.details}->>'taskId'=${contactTasks.taskId}::text`),
      )
      .where(
        and(
          inArray(contactEvents.orgId, ids),
          promisedInCampaign, eq(contactEvents.eventKind, 'finish'),
          sql`(${contactEvents.details}->>'promised'='true' or (${contactEvents.details}->>'promised' is null and ${contactEvents.details}->>'outcome' in ('transfer','callback','interrupted')))`,
          gte(promised, start.toISOString()),
          lt(promised, end.toISOString()),
          ownerId ? eq(contactTasks.ownerId, ownerId) : undefined,
        ),
      );
    const extra = await tx.select({
      id: contactEvents.objectId, orgId: contactEvents.orgId, taskId: contactTasks.taskId, owner: contactTasks.ownerId,
      due: contactTasks.initialDueOn, current: contactTasks.dueOn, finished: contactTasks.finishedOn, status: contactTasks.status,
    }).from(contactEvents).innerJoin(contactTasks, and(eq(contactEvents.orgId, contactTasks.orgId),
      sql`coalesce(${contactTasks.originId},${contactEvents.objectId})=${contactEvents.objectId}`,
      sql`${contactEvents.details}->'actions' @> jsonb_build_array(jsonb_build_object('taskId',${contactTasks.taskId}::text))`))
      .where(and(inArray(contactEvents.orgId, ids), promisedInCampaign, eq(contactEvents.eventKind,'finish'),
        gte(contactTasks.initialDueOn, start), lt(contactTasks.initialDueOn,end),
        ownerId ? eq(contactTasks.ownerId,ownerId) : undefined));
    const now = Date.now();
    const promises = [...obligations, ...extra].map((p) => ({ ...p, due: new Date(p.due) }));
    const approved = reviews.filter((r) => ['published', 'final'].includes(r.status) && r.score !== null);
    const fulfilled = promises.filter(p => p.status === 'done' && p.finished && p.finished <= p.due).length;
    const operations = {
      fulfilled,
      organizations: organizations.size,
      contacted: contacted.size,
      reachOrganizations: percent(contacted.size, organizations.size),
      pairs,
      reviewCoverage: percent(approved.length, pairs),
      critical: approved.filter((r) => r.critical).length,
      opening: percent(checks.filter((c) => c.opening).length, checks.length),
      closing: percent(checks.filter((c) => c.closing).length, checks.length),
      skipped: checks.filter((c) => c.exception).length,
      promises: promises.length,
      kept: percent(fulfilled, promises.length),
      rescheduled: promises.filter((p) => +p.current !== +p.due).length,
      overdue: promises.filter((p) => !p.finished && +p.due < now).length,
      cancelled: promises.filter((p) => p.status === 'cancelled').length,
    };
    const monthly = new Map<string, { agent: string; channel: string; month: string; count: number; sum: number; critical: number }>();
    for (const review of approved) {
      const month = new Date(+review.at! + 5 * 3600000).toISOString().slice(0,7);
      const key = [month, review.agentId, review.channel].join('/');
      const stat = monthly.get(key) ?? { month, agent: review.agentId, channel: review.channel, count: 0, sum: 0, critical: 0 };
      stat.count++;
      stat.sum += review.score!;
      if (review.critical) stat.critical++;
      monthly.set(key,stat);
    }
    const trend = [...monthly.values()].sort((a,b) => b.month.localeCompare(a.month))
      .map(s => ({ ...s, average: Math.round(s.sum * 10 / s.count) / 10 }));
    const campaigns = new Map<string, { id:string; total:number; done:number; onTime:number; verify:number }>();
    for (const task of tasks) {
      if (!task.campaignId) continue;
      const stat = campaigns.get(task.campaignId) ?? { id:task.campaignId, total:0, done:0, onTime:0, verify:0 };
      stat.total++;
      if (task.status === 'verify') stat.verify++;
      if (task.status === 'done') {
        stat.done++;
        if (task.finishedOn && task.finishedOn <= task.initialDueOn) stat.onTime++;
      }
      campaigns.set(stat.id,stat);
    }
    const members = compareContacts(tasks,calls,reviews,false);
    const visibleIds = new Set(choices.map(c=>c.id));
    const byCampaign = compareContacts(tasks,calls,reviews,true).filter(g=>visibleIds.has(g.id));
    return { members, byCampaign, choices, trend, campaigns: [...campaigns.values()], tasks, calls, reviews, exceptions, checks, promises, operations, totals: contactTotals(tasks, calls, reviews) };
  });
}

/** Выгрузка содержит только идентификаторы, коды, сроки и числа. Текстов и телефонов нет. */
export async function exportContacts(ctx: StaffContext, input: unknown) {
  const data = await contactReport(ctx, input);
  const filters = filter.parse(input);
  const rows = [
    ...data.tasks.map((t) => ['task', t.id, t.orgId, t.ownerId, t.initialDueOn.toISOString(), t.status, null, t.finishedOn?.toISOString(), null]),
    ...data.calls.map((c) => [
      'call',
      c.id,
      c.orgId,
      c.actorId,
      c.at.toISOString(),
      c.verified ? 'verified' : 'manual',
      Number(c.reached),
      null,
      c.eventId,
    ]),
    ...data.exceptions.map((e) => ['exception', e.id, e.orgId, e.actorId, e.at.toISOString(), e.outcome, null, null, e.eventId]),
    ...data.checks.flatMap((c) => [
      ['checklist', c.id, c.orgId, c.owner, c.at?.toISOString(), 'opening', Number(c.opening), null, null],
      ['checklist', c.id, c.orgId, c.owner, c.at?.toISOString(), 'closing', Number(c.closing), null, null],
    ]),
    ...data.promises.map((p) => ['promise', p.taskId, p.orgId, p.owner, p.due.toISOString(), p.status, p.current.toISOString(), p.finished?.toISOString(), null]),
    ...data.reviews.map((r) => ['review', r.id, r.orgId, r.agentId, r.at?.toISOString(), r.status, r.score, null, null]),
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
  return ['kind,id,org_id,actor_id,time,status,value,finished_on,event_id', ...rows.map((row) => row.map(cell).join(','))].join('\r\n');
}
