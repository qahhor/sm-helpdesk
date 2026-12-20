import 'server-only';
import { and, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { readSettings, writeAudit, type StaffContext } from '@/modules/hdc/api';
import { defaultChecklist, type Checklist } from '@/modules/hdr/api/contact-scripts';
import { gradeReview, invalid } from '../contacts';
import { QA_CRITERIA } from '../pref';
import { contacts, contactJobs as jobs } from '../schema';
import { HdtError } from '../error';
import { allowedOrgs, contactAccess } from './contacts';
import { contactLabEnabled, versionFor, type ProcessFacts, selector, trainingScenario, type runTrainingExample } from './contact-quality-training';

import { benchmarkReport } from '../contact-benchmark';
type Gold = { values:number[]; critical:boolean };
type Panel = { first?: Gold; second?: Gold; gold?: Gold; status: 'waiting' | 'conflict' | 'agreed' | 'arbitrated'; score: number | null; expires: string };
type Output = Awaited<ReturnType<typeof runTrainingExample>> & { facts?: ProcessFacts; panel?: Panel };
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
    recording: sql<string>`${contacts.answers}->>'recording'`,
    rules: sql<number>`coalesce((${contacts.answers}->>'rulesVersion')::int,2)`,
    revision: sql<number>`(${contacts.script}->>'revision')::int`,
    checks: sql<Checklist>`${contacts.script}->'checklist'`,
    done: sql<string[]>`${contacts.answers}->'checked'`,
    steps: sql<number>`jsonb_array_length(${contacts.answers}->'path')`,
    method: sql<string>`${contacts.answers}->>'identityMethod'`,
    path:sql<string[]>`${contacts.answers}->'path'`,
    routes:sql<Array<{key:string;routes:Record<string,string>}>>`(select jsonb_agg(jsonb_build_object('key',s->'key','routes',s->'routes')) from jsonb_array_elements(${contacts.script}->'steps') s)`,
    bypass:sql<string[]>`(select coalesce(jsonb_agg(e->'key'),'[]'::jsonb) from jsonb_array_elements(${contacts.answers}->'entries') e where e->>'stale'='false' and length(e->>'skip')>0)`,
    skips:sql<string[]>`array(select jsonb_object_keys(${contacts.answers}->'skips'))`,
    surveySkip:sql<boolean>`${contacts.answers} ? 'surveySkip'`,
    participants: sql<unknown>`${contacts.answers}->'participants'`,
  }).from(contacts).where(and(eq(contacts.contactId, id), eq(contacts.channel, channel)));
  if (!row || (channel === 'phone' && ['none','denied'].includes(row.recording)) || !pilot.includes(row.org) || row.operator === owner ||
    !Array.isArray(row.participants) || row.participants.includes(owner) ||
    !(await allowedOrgs(tx, [row.org])).length) return null;
  const required = Object.entries(row.checks ?? defaultChecklist).filter(([,v]) => v === 'required');
  let step='start';
  const route=(row.path??[]).map(choice=>{
    const event={step,choice,skipped:row.bypass.includes(step)};
    step=row.routes?.find(s=>s.key===step)?.routes[choice]??'';
    return event;
  });
  const facts: ProcessFacts = {
    route,
    items:Object.entries(row.checks??defaultChecklist).map(([key,rule])=>({key,required:rule==='required',
      state:row.done?.includes(key)?'checked':row.skips?.includes(key)||(key==='survey'&&row.surveySkip)?'skip':'unchecked'})),
    rules: row.rules, revision: row.revision, required: required.length,
    checked: required.filter(([k]) => row.done?.includes(k)).length, steps: row.steps,
    verified: !!row.method && row.done?.includes('identity'),
  };
  return { ...row, facts };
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
    if (result && 'model' in result && result.model !== versionFor(key)) return [];
    const reviewed = job.decision ? signed.parse(job.decision) : null;
    return [{ job, key, result, reviewed, state }];
  });
}
type Rows = Awaited<ReturnType<typeof visible>>;
function verdict(row:Rows[number]) {
  if (!row.reviewed) return null;
  if (!row.key.blind) return row.reviewed;
  const panel=row.result?.panel;
  return panel?.gold && Date.parse(panel.expires)>Date.now() ? {...row.reviewed,...panel.gold} : null;
}

/** Один итог по материалу и версии. В протокол не передаются имена и тексты. */
function protocols(rows: Rows) {
  const sets = new Map<string,Map<string,unknown>>();
  for (const row of rows) {
    const {key,result,job}=row;
    if (!key.blind || !result || !('analysis' in result)) continue;
    const gold=verdict(row);
    if (!gold) continue;
    const versions = {model:gold.model, rules:result.facts?.rules ?? 2,
      instruction:key.fixture?'dialogue-2':'dictionary-v3', dataset:key.fixture?'fixtures-v1':'cc1-training-v2'};
    const version=JSON.stringify(versions);
    const group=sets.get(version) ?? new Map<string,unknown>();
    const sample=trainingScenario(key).sample;
    const evidence=result.analysis.findings.map(f=>sample.lines.find(l=>l.id===f.evidence));
    const panel=result.panel;
    if (!panel?.first || !panel.second) continue;
    group.set(job.digest,{versions,result:{
      id:job.digest,language:key.language,channel:key.channel,synthetic:true,
      reviewers:['first','second'],first:panel.first,second:panel.second,
      ...(panel.status==='arbitrated'?{adjudicator:'third',adjudicated:panel.gold}:{}),
      prediction:{critical:gold.flagged,values:gold.proposed},criticalReferral:gold.flagged,
      linksValid:evidence.every(Boolean), speakersValid:evidence.every(l=>l?.speaker==='staff'),
      privacyValid:sample.synthetic && contactLabEnabled(),
    }});
    sets.set(version,group);
  }
  return [...sets.values()].map(set=>benchmarkReport([...set.values()]));
}

function groups(rows: Rows) {
  const versions = new Set(['local-v3', ...rows.map(r => versionFor(r.key))]);
  return [...versions].flatMap(labVersion => ['ru', 'uz', 'en'].flatMap(language => ['chat', 'phone'].map(channel => {
    const group = rows.filter(({ key }) => versionFor(key) === labVersion && key.language === language && key.channel === channel);
    const decisions = group.flatMap(row => {
      const final=verdict(row);
      return final?.model===labVersion ? [final] : [];
    });
    return {
      channel, language, model: labVersion, ...comparison(decisions),
      oldest: group.filter(r=>r.job.status !== 'done').map(r=>r.job.createdOn).sort((a,b)=>+a-+b)[0],
      queued: group.filter((r) => r.job.status !== 'done').length,
      failed: group.filter((r) => r.result?.status === 'manual' && !('reason' in r.result)).length,
      missing: group.filter((r) => r.result && 'reason' in r.result && r.result.reason === 'insufficient').length,
      total: group.length
    };
  })));
}

export async function pausedLab(tx: Tx, owner: string, pilot: string[], phone: boolean, payload: unknown) {
  const key = selector.parse(payload);
  return groups(await visible(tx, owner, pilot, phone)).some(g => g.model === versionFor(key) && g.channel === key.channel && g.language === key.language && g.paused);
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
        const paused = summary.some(g => g.model === versionFor(key) && g.language === key.language && g.channel === key.channel && g.paused);
        const detail = !!contactId && !paused && result && 'analysis' in result;
        const panel = reviewed && result?.panel && new Date(result.panel.expires) > new Date() ? result.panel : null;
        return {
          id: job.jobId, contactId: job.sourceId!, orgId: job.sourceOrgId!, expires: job.expiresOn,
          language: key.language, channel: key.channel, example: key.example, model: versionFor(key),
          facts: result?.facts, panel:panel ? {status:panel.status,score:panel.score,expires:panel.expires}:null, blind: !!key.blind, custom: !!key.fixture,
          status: paused ? 'paused' : state === 'open' ? 'waiting' : reviewed ? 'signed' :
            key.blind && result && 'analysis' in result ? 'draft' :
            result && 'reason' in result ? result.reason : result?.status ?? job.status,
          analysis: detail && !key.blind ? result.analysis : null,
          lines: detail ? trainingScenario(key).sample.lines : [],
          focus:key.fixture?.focus, original:detail?key.fixture?.lines.map((l,i)=>({...l,id:'r'+i})):undefined,
          signed: reviewed && !paused && !key.blind ? reviewed : null,
          score: key.blind ? panel?.score ?? null : reviewed && !paused ? gradeReview(reviewed.values, reviewed.critical) : null
        };
      });
    return { items, protocols: orgId || contactId ? [] : protocols(all), groups: summary, used: used?.n ?? 0, phone: access.phone };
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
    if (row.reviewed || model !== versionFor(row.key) || groups(rows).some(g => g.model === model && g.channel === row.key.channel &&
      g.language === row.key.language && g.paused)) throw new HdtError('changed');
    const proposed = QA_CRITERIA.map(key => analysis.findings.find(f => f.criterion === key)!.value);
    const flagged = !!analysis.criticalSource;
    if (!row.key.blind && (proposed.some((p, i) => vote.values[i] !== p && vote.reasons[i] === 'agree') ||
      (vote.critical !== flagged && !vote.reasons.includes('risk')))) invalid();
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

/** Вызывается обработчиком после проверки допуска. Между владельцами передаётся только обезличенный итог. */
export async function refreshPanels(tx: Tx) {
  const records = await tx.select({
    id: jobs.itemId, digest: jobs.digest, owner: jobs.ownerId, decision: jobs.decision, version: jobs.sourceVersion,
    expires: jobs.expiresOn, result: jobs.result,
  }).from(jobs).where(and(eq(jobs.kind,'training'), eq(jobs.status,'done'), isNotNull(jobs.sourceId),
    gt(jobs.expiresOn,sql`now()`),sql`${jobs.payload}->>'blind'='true'`)).orderBy(jobs.itemId).for('update');
  const groups = new Map<string, typeof records>();
  for (const row of records) {
    const key = [row.digest,row.version,(row.result as {model?:string}).model].join('/');
    const members = groups.get(key) ?? [];
    members.push(row);
    groups.set(key,members);
  }
  for (const members of groups.values()) {
    const votes = members.flatMap(row => {
      const vote = signed.safeParse(row.decision);
      return vote.success && vote.data.reviewer === row.owner ? [{ ...vote.data, expires: row.expires }] : [];
    }).sort((a,b) => a.at.localeCompare(b.at) || a.reviewer.localeCompare(b.reviewer));
    const [a,b,c] = votes;
    const equal = a && b && a.critical === b.critical && a.values.every((v,i) => v === b.values[i]);
    const final = equal ? a : c;
    const panel: Panel = {
      status: !b ? 'waiting' : equal ? 'agreed' : c ? 'arbitrated' : 'conflict',
      score: final ? gradeReview(final.values,final.critical) : null,
      first: final && a ? {values:a.values,critical:a.critical}:undefined,
      second: final && b ? {values:b.values,critical:b.critical}:undefined,
      gold: final ? {values:final.values,critical:final.critical} : undefined,
      expires: new Date(Math.min(...members.map(r => +r.expires))).toISOString(),
    };
    for (const row of members) {
      const previous = (row.result as Output).panel;
      if (previous?.status === panel.status && previous.score === panel.score && previous.expires === panel.expires && JSON.stringify(previous.gold?.values)===JSON.stringify(panel.gold?.values) && previous.gold?.critical===panel.gold?.critical && JSON.stringify(previous.first?.values)===JSON.stringify(panel.first?.values) && JSON.stringify(previous.second?.values)===JSON.stringify(panel.second?.values) && previous.first?.critical===panel.first?.critical && previous.second?.critical===panel.second?.critical) continue;
      await tx.update(jobs).set({ result: { ...(row.result as object), panel } }).where(eq(jobs.itemId,row.id));
      await writeAudit(tx, { action:'org.campaign_changed', objectType:'organization', objectId:row.id,
        diff:{kind:'trainingPanel',status:panel.status} });
    }
  }
}
