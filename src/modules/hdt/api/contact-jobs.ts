import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNull, isNotNull, lte, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { noProtoKeys } from '@/lib/no-proto';
import type { Tx } from '@/db/client';
import { withActor, type SystemActor } from '@/db/with-actor';
import { readSettings, readSettingTx, writeAudit, type StaffContext } from '@/modules/hdc/api';
import { callMembersTx, staffRoster } from '@/modules/hdu/api/automation';
import { contactJobs as jobs, contacts } from '../schema';
import { readContactsCsv, type ImportedContact } from '../contact-import';
import { invalid } from '../contacts';
import { HdtError } from '../error';
import { contactOrgIds } from '../core/contact-scope';
import { allowedOrgs, contactAccess } from './contacts';
import { saveCampaignDraftTx, validatePlan } from './contact-campaigns';
import { labSource, pausedLab, refreshPanels } from './contact-lab';
import { contactLabEnabled, runTrainingExample, selector, trainingScenario, type ProcessFacts } from './contact-quality-training';

const upload = z.strictObject({
  id: z.uuid(),
  part: z.int().min(0).max(19),
  total: z.int().min(1).max(10000),
  csv: z.string().max(262144),
  plan: noProtoKeys(z.unknown()),
});
const sample = selector.extend({ replaces: z.uuid().optional(), id: z.uuid(), contactId: z.uuid().optional() });
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Job = typeof jobs.$inferSelect;
type ImportData = { plan: unknown; rows: ImportedContact[] };
const release = { leaseId: null, leaseUntil: null };
const erased = { ...release, status: 'cancelled', result: {}, payload: {}, decision: null, sourceOrgId: null, sourceId: null, sourceVersion: null };
async function manager(ctx: StaffContext) {
  const access = await contactAccess(ctx);
  if (!access.manager) throw new HdtError('forbidden');
  return access;
}
function idOf(input: unknown) {
  const id = z.uuid().safeParse(input);
  if (!id.success) invalid();
  return id.data;
}
async function audit(tx: Tx, id: string, kind: string, part?: number) {
  await writeAudit(tx, { action: 'org.campaign_changed', objectType: 'organization', objectId: id, diff: { kind, part } });
}
async function lock(tx: Tx, id: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id},7760))`);
}
async function own(tx: Tx, id: string, owner: string) {
  return tx
    .select()
    .from(jobs)
    .where(and(eq(jobs.jobId, id), eq(jobs.ownerId, owner), eq(jobs.part, 0), gt(jobs.expiresOn, sql`now()`)))
    .limit(1)
    .then((rows) => rows[0]);
}

/** Исходный файл не сохраняем. Неоднозначный код нельзя разрешить позднее в другой организации. */
export async function stageImport(ctx: StaffContext, input: unknown) {
  const parsed = upload.safeParse(input);
  if (!parsed.success) invalid();
  const { id, part, total, csv, plan } = parsed.data;
  const { access, data } = await validatePlan(ctx, plan);
  if (data.mode !== 'manual' || data.daily || data.ids.length || data.csv !== undefined) invalid();
  const rows = readContactsCsv(csv, data.goal, new Date());
  if (rows.length !== Math.min(500, total - part * 500)) invalid();
  const normalized = { ...data, due: data.due.toISOString() };
  const hash = digest([normalized, total, part, csv]);
  const ownerId = ctx.actor.userId;
  return withActor(ctx.actor, async (tx) => {
    await lock(tx, id);
    const first = await own(tx, id, ownerId);
    if (!first && part !== 0) throw new HdtError('changed');
    if (first) {
      if (
        first.kind !== 'import' ||
        first.total !== total ||
        ['cancelled', 'imported'].includes(first.status) ||
        digestCanonical((first.payload as ImportData).plan) !== digestCanonical(normalized)
      )
        throw new HdtError('changed');
      const [previous] = await tx
        .select({ digest: jobs.digest })
        .from(jobs)
        .where(and(eq(jobs.jobId, id), eq(jobs.part, part)));
      if (previous) {
        if (previous.digest !== hash) throw new HdtError('changed');
        return id;
      }
    }
    const orgs = await allowedOrgs(tx, access.pilot);
    const byId = new Set(orgs.map((o) => o.orgId));
    const codes = new Map<string, string | null>();
    for (const org of orgs)
      if (org.externalCompanyId) codes.set(org.externalCompanyId, codes.has(org.externalCompanyId) ? null : org.orgId);
    const clean = rows.map((r) => {
      const line = r.line + part * 500;
      const code = byId.has(r.code) ? r.code : z.uuid().safeParse(r.code).success ? null : codes.get(r.code);
      return code && !r.error ? { ...r, line, code } : { line, code: '', error: r.error ?? 'unknown' };
    });
    const inserted = await tx
      .insert(jobs)
      .values({
        jobId: id,
        ownerId,
        part,
        total,
        kind: 'import',
        amount: clean.length,
        status: 'queued',
        digest: hash,
        payload: { plan: normalized, rows: clean },
        expiresOn: first?.expiresOn,
      })
      .onConflictDoNothing()
      .returning({ id: jobs.itemId });
    if (!inserted.length) throw new HdtError('changed');
    if (!part) await audit(tx, id, 'importStarted');
    return id;
  });
}

// PostgreSQL меняет порядок полей jsonb. Для сравнения плана сортируем и вложенные ключи.
function digestCanonical(value: unknown) {
  return digest(
    JSON.stringify(value, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    ),
  );
}

export async function contactJobs(ctx: StaffContext) {
  await manager(ctx);
  return withActor(ctx.actor, (tx) =>
    tx
      .select({
        id: jobs.jobId,
        total: jobs.total,
        name: sql<string>`max(${jobs.payload}->'plan'->>'name')`,
        received: sql<number>`sum(${jobs.amount})::int`,
        processed: sql<number>`coalesce(sum(${jobs.amount}) filter(where ${jobs.status}='done'),0)::int`,
      })
      .from(jobs)
      .where(
        and(eq(jobs.ownerId, ctx.actor.userId), eq(jobs.kind, 'import'), gt(jobs.expiresOn, sql`now()`), inArray(jobs.status, ['queued', 'processing', 'done'])),
      )
      .groupBy(jobs.jobId, jobs.total)
      .orderBy(desc(sql`max(${jobs.createdOn})`))
      .limit(50),
  );
}

export async function cancelContactJob(ctx: StaffContext, input: unknown) {
  const id = idOf(input);
  await manager(ctx);
  await withActor(ctx.actor, async (tx) => {
    await lock(tx, id);
    const row = await own(tx, id, ctx.actor.userId);
    if (!row) throw new HdtError('not_found');
    if (row.status === 'cancelled') return;
    if (row.status === 'imported') throw new HdtError('changed');
    await tx.update(jobs).set(erased).where(eq(jobs.jobId, id));
    await audit(tx, id, 'jobCancelled');
  });
}

/** Подтверждение списка ещё не запускает кампанию. Повтор возвращает тот же черновик. */
export async function finishImport(ctx: StaffContext, input: unknown) {
  const id = idOf(input);
  await manager(ctx);
  const first = await withActor(ctx.actor, (tx) => own(tx, id, ctx.actor.userId));
  if (!first || first.kind !== 'import') throw new HdtError('not_found');
  if (first.status === 'imported') return idOf((first.result as { id: string }).id);
  if (first.status !== 'done') throw new HdtError('changed');
  const { access, data } = await validatePlan(ctx, (first.payload as ImportData).plan);
  return withActor(ctx.actor, async (tx) => {
    await lock(tx, id);
    const parts = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.jobId, id), eq(jobs.ownerId, ctx.actor.userId), gt(jobs.expiresOn, sql`now()`)))
      .orderBy(asc(jobs.part))
      .for('update');
    if (parts[0]?.status === 'imported') return idOf((parts[0].result as { id: string }).id);
    if (parts.length !== Math.ceil(first.total / 500) || parts.some((p, i) => p.status !== 'done' || p.part !== i))
      throw new HdtError('changed');
    const imported = parts.flatMap((p) => (p.result as { rows: ImportedContact[] }).rows);
    if (imported.length !== first.total) throw new HdtError('changed');
    const draft = await saveCampaignDraftTx(tx, access, data, imported);
    await tx
      .update(jobs)
      .set({ ...release, status: 'imported', payload: {}, result: { id: draft.id } })
      .where(eq(jobs.jobId, id));
    await audit(tx, id, 'importFinished');
    return draft.id;
  });
}

async function switches() {
  const flags = await readSettings(['cc1.enabled', 'cc1.analysis', 'cc1.transcription', 'cc1.campaigns']);
  const enabled = flags.get('cc1.enabled') === true;
  return {
    imports: enabled && flags.get('cc1.campaigns') !== false,
    training: enabled && contactLabEnabled() && flags.get('cc1.analysis') === true,
    phone: flags.get('cc1.transcription') === true,
  };
}

export async function queueTraining(ctx: StaffContext, input: unknown) {
  const access = await manager(ctx);
  const parsed = sample.safeParse(input);
  if (!parsed.success) invalid();
  const { id, contactId, replaces, ...payload } = parsed.data;
  if ((payload.fixture || payload.blind) && (!contactId || !contactLabEnabled())) invalid();
  if (payload.fixture) {
    const lines = payload.fixture.lines;
    if (!lines.some(l => l.speaker === 'client') || !lines.some(l => l.speaker === (payload.fixture!.focus??'staff')) ||
        (payload.channel === 'chat' && lines.some(l => l.from !== undefined || l.to !== undefined)) ||
        (payload.channel==='phone' && lines.some((l,i)=>l.from===undefined || !l.to || l.to<=l.from || l.from<(lines[i-1]?.to??0))) ||
        !trainingScenario(payload).sample.lines.length) invalid();
    payload.example = 0;
  }
  if (contactId && (ctx.actor.staffRole !== 'admin' || payload.example === undefined)) throw new HdtError('forbidden');
  const flags = await switches();
  if (!flags.training || (payload.channel === 'phone' && !flags.phone)) throw new HdtError('forbidden');
  const ownerId = ctx.actor.userId;
  return withActor(ctx.actor, async (tx) => {
    await lock(tx, ownerId);
    const row = await own(tx, id, ownerId);
    const source = contactId ? await labSource(tx, contactId, ownerId, payload.channel, access.pilot) : null;
    if (contactId && !source) throw new HdtError('not_found');
    const hash = digest({ contactId, payload });
    if (row) {
      if (row.kind !== 'training' || row.digest !== hash || row.status === 'cancelled') throw new HdtError('changed');
      return id;
    }
    if (contactId) {
      const [found] = await tx.select({ id: jobs.jobId, hash: jobs.digest }).from(jobs)
        .where(and(eq(jobs.ownerId,ownerId),eq(jobs.sourceId,contactId)));
      if (found && found.hash === hash) return found.id;
      if (await pausedLab(tx,ownerId,access.pilot,flags.phone,payload)) throw new HdtError('changed');
      if (found || replaces) {
        if (!found || replaces !== found.id || !payload.fixture) throw new HdtError('changed');
        const [old] = await tx.update(jobs).set(erased).where(and(eq(jobs.jobId,found.id),
          eq(jobs.ownerId,ownerId),eq(jobs.sourceId,contactId),eq(jobs.status,'done'),isNull(jobs.decision)))
          .returning({id:jobs.jobId});
        if (!old) throw new HdtError('changed');
        await audit(tx,found.id,'trainingReplaced');
      }
    }
    const [budget] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(jobs)
      .where(and(eq(jobs.ownerId, ownerId), eq(jobs.kind, 'training')));
    if ((budget?.n ?? 0) >= 30) throw new HdtError('forbidden');
    await tx
      .insert(jobs)
      .values({ sourceId: contactId, sourceOrgId: source?.org, jobId: id, part: 0, kind: 'training', ownerId, total: 1, amount: 1, status: 'queued', digest: hash, payload });
    await audit(tx, id, 'trainingQueued');
    return id;
  });
}

export async function trainingResult(ctx: StaffContext, input: unknown) {
  await manager(ctx);
  const flags = await switches();
  if (!flags.training) return { status: 'disabled' };
  const row = await withActor(ctx.actor, (tx) => own(tx, idOf(input), ctx.actor.userId));
  if (!row || row.sourceId || row.kind !== 'training') throw new HdtError('not_found');
  if (row.status === 'cancelled' || (!flags.phone && (row.payload as { channel: string }).channel === 'phone'))
    return { status: 'disabled' };
  return row.status === 'done' ? (row.result as { status: string }) : { status: row.status };
}

function workerTx<T>(actor: SystemActor, fn: (tx: Tx) => Promise<T>) {
  return withActor(actor, async (tx) => {
    await tx.execute(sql`select set_config('app.cc1_jobs','1',true)`);
    return fn(tx);
  });
}
async function inspectPart(tx: Tx, job: Job, scope: Set<string>) {
  const { rows } = job.payload as ImportData;
  const ids = [...new Set(rows.filter((r) => scope.has(r.code)).map((r) => r.code))];
  const orgs = new Set((await allowedOrgs(tx, ids)).map((o) => o.orgId));
  const members = await callMembersTx(
    tx,
    ids,
    rows.flatMap((r) => (r.personId ? [r.personId] : [])),
  );
  return {
    rows: rows.map((r) => {
      if (r.error) return r;
      if (!orgs.has(r.code)) return { line: r.line, code: '', error: 'unknown' };
      if (!members.has(r.code + '/' + r.personId)) return { line: r.line, code: '', error: 'person' };
      return r;
    }),
  };
}

/** Захват и запись разделены. Истёкший захват восстанавливается, отмена выигрывает у позднего ответа. */
export async function runContactJobs(actor: SystemActor, limit = 40) {
  if (actor.type !== 'system' || actor.job !== 'contact.process') throw new HdtError('forbidden');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) invalid();
  const flags = await switches();
  const scope = new Set(await contactOrgIds());
  await workerTx(actor, async (tx) => {
    const expired = await tx.delete(jobs).where(lte(jobs.expiresOn, sql`now()`)).returning({ id: jobs.jobId, source: jobs.sourceId });
    for (const row of expired) if (row.source) await audit(tx, row.id, 'trainingExpired');
    if (!flags.training || !flags.phone) {
      const stopped = await tx
        .update(jobs)
        .set(erased)
        .where(
          and(
            eq(jobs.kind, 'training'),
            inArray(jobs.status, ['queued', 'processing', 'done']),
            flags.training ? sql`${jobs.payload}->>'channel'='phone'` : undefined,
          ),
        )
        .returning({ id: jobs.jobId });
      for (const row of stopped) await audit(tx, row.id, 'trainingDisabled');
    }
  });
  if (!flags.imports && !flags.training) return;
  // Очистка не зависит от выдачи интерфейса и не ждёт очередного запуска модели.
  const linked = await workerTx(actor, (tx) =>
    tx.select({
      itemId: jobs.itemId, jobId: jobs.jobId, ownerId: jobs.ownerId, payload: jobs.payload,
      sourceId: jobs.sourceId, sourceOrgId: jobs.sourceOrgId, sourceVersion: jobs.sourceVersion,
    }).from(jobs).where(isNotNull(jobs.sourceId)),
  );
  for (const job of linked) {
    const [staff] = await staffRoster(job.ownerId);
    await workerTx(actor, async tx => {
      const key = selector.safeParse(job.payload);
      const source = staff?.role === 'admin' && key.success && scope.has(job.sourceOrgId!)
        ? await labSource(tx, job.sourceId!, job.ownerId, key.data.channel, [job.sourceOrgId!]) : null;
      if (source && (job.sourceVersion === null || job.sourceVersion === source.version)) return;
      const [gone] = await tx.update(jobs).set(erased)
        .where(and(eq(jobs.itemId,job.itemId),isNotNull(jobs.sourceId))).returning({ id: jobs.jobId });
      if (gone) await audit(tx,job.jobId,'trainingRevoked');
    });
  }
  const permittedOwner = async (owner: string) =>
    (await staffRoster(owner)).some((p) => p.userId === owner && (p.role === 'admin' || (p.role === 'care' && p.isLead)));
  for (let i = 0; i < limit; i++) {
    const job = await workerTx(actor, async (tx) => {
      const [item] = await tx
        .select()
        .from(jobs)
        .where(
          and(
            gt(jobs.expiresOn, sql`now()`),
            or(isNull(jobs.sourceId), inArray(jobs.sourceId,
              tx.select({ id: contacts.contactId }).from(contacts).where(eq(contacts.status,'closed')))),
            flags.imports && flags.training ? undefined : eq(jobs.kind, flags.imports ? 'import' : 'training'),
            or(eq(jobs.status, 'queued'), and(eq(jobs.status, 'processing'), lte(jobs.leaseUntil, sql`now()`))),
          ),
        )
        .orderBy(asc(jobs.createdOn), asc(jobs.itemId))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!item) return;
      const [claimed] = await tx
        .update(jobs)
        .set({ status: 'processing', leaseId: randomUUID(), leaseUntil: sql`now()+interval '2 minutes'` })
        .where(eq(jobs.itemId, item.itemId))
        .returning();
      return claimed;
    });
    if (!job) break;
    let facts: ProcessFacts | undefined;
    const sourceCheck = async () => {
      if (!job.sourceId) return null;
      const [staff] = await staffRoster(job.ownerId);
      if (staff?.role !== 'admin') return null;
      const pilot = await contactOrgIds();
      const key = selector.parse(job.payload);
      return workerTx(actor, async tx => {
        const source = await labSource(tx,job.sourceId!,job.ownerId,key.channel,pilot);
        if (source?.status !== 'closed' || await pausedLab(tx,job.ownerId,pilot,flags.phone,key)) return null;
        facts = source.facts;
        return source.version;
      });
    };
    const version = await sourceCheck();
    const permittedBefore = job.sourceId ? !!version : await permittedOwner(job.ownerId);
    let result: unknown = null;
    if (permittedBefore) {
      if (job.kind === 'import') result = await workerTx(actor, (tx) => inspectPart(tx, job, scope));
      else {
        const current = await switches();
        if (current.training && (current.phone || (job.payload as { channel: string }).channel !== 'phone')) {
          try {
            const answer = await runTrainingExample(job.payload, facts);
            if (answer.status !== 'disabled') result = facts ? { ...answer, facts } : answer;
          } catch {
            // Сбой учебного обработчика не задерживает очередь и не попадает в ответ или журнал.
            result = { status: 'manual' };
          }
        }
      }
    }
    const permitted = result !== null && (job.sourceId ? (await sourceCheck()) === version : await permittedOwner(job.ownerId));
    const keepGoing = await workerTx(actor, async (tx) => {
      const enabled = (await readSettingTx(tx, 'cc1.enabled')) === true;
      const allow =
        enabled &&
        (job.kind === 'import'
          ? (await readSettingTx(tx, 'cc1.campaigns')) !== false
          : contactLabEnabled() &&
            (await readSettingTx(tx, 'cc1.analysis')) === true &&
            ((job.payload as { channel: string }).channel !== 'phone' ||
              (await readSettingTx(tx, 'cc1.transcription')) === true));
      const [written] = await tx
        .update(jobs)
        .set(
          !permitted || (!allow && job.kind === 'training')
            ? erased
            : { ...release, sourceVersion: version, status: allow ? 'done' : 'queued', result: allow ? result : {} },
        )
        .where(
          and(
            eq(jobs.itemId, job.itemId),
            eq(jobs.status, 'processing'),
            eq(jobs.leaseId, job.leaseId!),
            gt(jobs.expiresOn, sql`now()`),
          ),
        )
        .returning({ id: jobs.itemId });
      if (written) await audit(tx, job.jobId, allow && permitted ? 'jobProcessed' : 'jobStopped', job.part);
      return allow;
    });
    if (!keepGoing) break;
  }
  if (flags.training) await workerTx(actor,refreshPanels);
}
