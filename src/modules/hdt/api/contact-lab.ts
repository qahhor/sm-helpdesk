import 'server-only';
import { and, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { readSettings, writeAudit, type StaffContext } from '@/modules/hdc/api';
import { gradeReview, invalid } from '../contacts';
import { QA_CRITERIA } from '../pref';
import { contacts, contactJobs as jobs } from '../schema';
import { HdtError } from '../error';
import { allowedOrgs, contactAccess } from './contacts';
import { contactLabEnabled, labVersion, selector, trainingScenario, type runTrainingExample } from './contact-quality-training';

type Output = Awaited<ReturnType<typeof runTrainingExample>>;
const points = z.array(z.int().min(0).max(2)).length(QA_CRITERIA.length);
const decision = z.strictObject({
  values: points, critical: z.boolean(), reasons: z.array(z.enum(['agree', 'content', 'speaker', 'context', 'risk'])).length(QA_CRITERIA.length),
  confirmed: z.literal(true),
});
const selection = selector.extend({ example: z.int().min(0).max(49) });
const signed = decision.extend({ proposed: points, flagged: z.boolean(), reviewer: z.uuid(), at: z.iso.datetime(), model: z.string() });
type Signed = z.infer<typeof signed>;

export async function labAccess(ctx: StaffContext) {
  if (!contactLabEnabled() || ctx.actor.staffRole !== 'admin') return null;
  const flags = await readSettings(['cc1.enabled', 'cc1.analysis', 'cc1.transcription']);
  if (flags.get('cc1.enabled') !== true || flags.get('cc1.analysis') !== true) return null;
  const access = await contactAccess(ctx, true);
  return access.manager ? { pilot: access.pilot, phone: flags.get('cc1.transcription') === true } : null;
}

/** Только реквизиты контакта. Текст, сводка, телефон и запись не входят в запрос модели. */
export async function labSource(tx: Tx, id: string, owner: string, channel: string, pilot: readonly string[]) {
  const [row] = await tx.select({
    org: contacts.orgId, version: contacts.version, status: contacts.status, operator: contacts.ownerId,
    participants: sql<unknown>`${contacts.answers}->'participants'`,
  }).from(contacts).where(and(eq(contacts.contactId, id), eq(contacts.channel, channel)));
  if (!row || !pilot.includes(row.org) || row.operator === owner ||
    !Array.isArray(row.participants) || row.participants.includes(owner) ||
    !(await allowedOrgs(tx, [row.org])).length) return null;
  return row;
}

function comparison(records: Signed[]) {
  const matched = QA_CRITERIA.map((_, i) => records.filter((d) => d.values[i] === d.proposed[i]).length);
  const count = records.length;
  const agreement = count ? matched.reduce((a, b) => a + b, 0) / (count * QA_CRITERIA.length) : null;
  const missed = records.filter((d) => d.critical && !d.flagged).length;
  const normal = records.filter((d) => !d.critical);
  const falseAlarms = normal.filter((d) => d.flagged).length;
  const error = count ? records.reduce((sum, d) =>
    sum + Math.abs(gradeReview(d.values, d.critical)! - gradeReview(d.proposed, d.flagged)!), 0) / count : null;
  // Оперативная остановка в учебной смене. Не даёт допуска к рабочей обработке.
  const paused = missed > 0 || (count >= 5 && ((agreement ?? 0) < 0.85 || (error ?? 0) > 10 ||
    falseAlarms > normal.length * 0.1));
  return { count, agreement, matched, error, missed, falseAlarms, paused };
}

async function visible(tx: Tx, owner: string, pilot: string[], phone: boolean) {
  if (!pilot.length) return [];
  const rows = await tx.select({
    job: jobs, version: contacts.version, state: contacts.status,
    operator: contacts.ownerId, participants: sql<unknown>`${contacts.answers}->'participants'`
  })
    .from(jobs).innerJoin(contacts, and(eq(contacts.contactId, jobs.sourceId), eq(contacts.orgId, jobs.sourceOrgId)))
    .where(and(eq(jobs.ownerId, owner), eq(jobs.kind, 'training'), isNotNull(jobs.sourceId),
      inArray(jobs.status, ['queued', 'processing', 'done']), gt(jobs.expiresOn, sql`now()`),
      phone ? undefined : eq(contacts.channel, 'chat')));
  const scoped = [...new Set(rows.flatMap(({ job }) => job.sourceOrgId && pilot.includes(job.sourceOrgId) ? [job.sourceOrgId] : []))];
  const orgs = new Set((await allowedOrgs(tx, scoped)).map((o) => o.orgId));
  return rows.flatMap(({ job, version, state, operator, participants }) => {
    if (!orgs.has(job.sourceOrgId!) || operator === owner || !Array.isArray(participants) || participants.includes(owner) ||
      (job.status === 'done' && (version !== job.sourceVersion || state !== 'closed'))) return [];
    const key = selection.parse(job.payload);
    const result = job.status === 'done' ? job.result as Output : null;
    if (result && 'model' in result && result.model !== labVersion) return [];
    const reviewed = job.decision ? signed.parse(job.decision) : null;
    return [{ job, key, result, reviewed, state }];
  });
}
type Rows = Awaited<ReturnType<typeof visible>>;
function groups(rows: Rows) {
  return ['ru', 'uz', 'en'].flatMap(language => ['chat', 'phone'].map(channel => {
    const group = rows.filter(({ key }) => key.language === language && key.channel === channel);
    const decisions = group.flatMap(({ reviewed }) => reviewed?.model === labVersion ? [reviewed] : []);
    return {
      channel, language, model: labVersion, ...comparison(decisions),
      queued: group.filter((r) => r.job.status !== 'done').length,
      failed: group.filter((r) => r.result?.status === 'manual' && !('reason' in r.result)).length,
      missing: group.filter((r) => r.result && 'reason' in r.result && r.result.reason === 'insufficient').length,
      total: group.length
    };
  }));
}

export async function pausedLab(tx: Tx, owner: string, pilot: string[], phone: boolean, payload: unknown) {
  const key = selector.parse(payload);
  return groups(await visible(tx, owner, pilot, phone)).some(g => g.channel === key.channel && g.language === key.language && g.paused);
}

export async function labOverview(ctx: StaffContext, input: unknown) {
  const filter = z.strictObject({ orgId: z.uuid().optional(), contactId: z.uuid().optional() }).safeParse(input);
  if (!filter.success) invalid();
  const access = await labAccess(ctx);
  if (!access) return null;
  const { orgId, contactId } = filter.data;
  return withActor(ctx.actor, async tx => {
    const owner = ctx.actor.userId;
    const all = await visible(tx, owner, access.pilot, access.phone);
    const summary = groups(all);
    const [used] = await tx.select({ n: sql<number>`count(*)::int` }).from(jobs)
      .where(and(eq(jobs.ownerId, owner), eq(jobs.kind, 'training'), gt(jobs.expiresOn, sql`now()`)));
    const items = all.filter(({ job }) => (!orgId || job.sourceOrgId === orgId) && (!contactId || job.sourceId === contactId))
      .map(({ job, key, result, reviewed, state }) => {
        const paused = summary.some(g => g.language === key.language && g.channel === key.channel && g.paused);
        const detail = !!contactId && !paused && result && 'analysis' in result;
        return {
          id: job.jobId, contactId: job.sourceId!, orgId: job.sourceOrgId!, expires: job.expiresOn, ...key,
          status: paused ? 'paused' : state === 'open' ? 'waiting' : reviewed ? 'signed' :
            result && 'reason' in result ? result.reason : result?.status ?? job.status,
          analysis: detail ? result.analysis : null, lines: detail ? trainingScenario(key).sample.lines : [],
          signed: reviewed && !paused ? reviewed : null,
          score: reviewed && !paused ? gradeReview(reviewed.values, reviewed.critical) : null
        };
      });
    return { items, groups: summary, used: used?.n ?? 0, phone: access.phone };
  });
}

export async function signLab(ctx: StaffContext, input: unknown) {
  const parsed = decision.extend({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) invalid();
  const access = await labAccess(ctx);
  if (!access) throw new HdtError('forbidden');
  const { id, ...vote } = parsed.data;
  const owner = ctx.actor.userId;
  return withActor(ctx.actor, async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${owner},7760))`);
    const rows = await visible(tx, owner, access.pilot, access.phone);
    const row = rows.find(r => r.job.jobId === id);
    if (!row || !row.result || !('analysis' in row.result)) throw new HdtError('not_found');
    const { analysis, model } = row.result;
    if (row.reviewed || model !== labVersion || groups(rows).some(g => g.channel === row.key.channel &&
      g.language === row.key.language && g.paused)) throw new HdtError('changed');
    const proposed = QA_CRITERIA.map(key => analysis.findings.find(f => f.criterion === key)!.value);
    const flagged = !!analysis.criticalSource;
    if (proposed.some((p, i) => vote.values[i] !== p && vote.reasons[i] === 'agree') ||
      (vote.critical !== flagged && !vote.reasons.includes('risk'))) invalid();
    const verdict = signed.parse({ ...vote, flagged, proposed, reviewer: owner, at: new Date().toISOString(), model });
    const [saved] = await tx.update(jobs).set({ decision: verdict })
      .where(and(eq(jobs.jobId, id), eq(jobs.ownerId, owner), isNull(jobs.decision), eq(jobs.status, 'done'),
        gt(jobs.expiresOn, sql`now()`), sql`exists(select 1 from hdt_contacts c where c.contact_id=${jobs.sourceId}
          and c.version=${jobs.sourceVersion} and c.status='closed')`)).returning({ id: jobs.jobId });
    if (!saved) throw new HdtError('changed');
    await writeAudit(tx, {
      action: 'org.campaign_changed', objectType: 'organization', objectId: row.job.sourceOrgId!,
      orgId: row.job.sourceOrgId!, diff: { kind: 'trainingSigned', id, model }
    });
  });
}
