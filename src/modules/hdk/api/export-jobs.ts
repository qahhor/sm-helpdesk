import 'server-only';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { logEvent } from '@/lib/log';
import { withActor } from '@/db/with-actor';
import { getStorage, writeAudit } from '@/modules/hdc/api';
import { resolveExportReader } from '@/modules/hdu/api/export-reader';
import { fileKey, formats } from '../core/export-file-info';
import { exportSource, type ExportTarget, readExportImage } from '../core/export-source';
import { isHdkError } from '../error';
import { prepareTransferFile } from '../transfer/export-file';
import { renderExportPdf } from './export-pdf';

type Job = ExportTarget & { id: string; actorKind: 'client' | 'staff'; requestedBy: string; orgId: string | null;
  format: 'markdown' | 'docx' | 'pdf'; attempt: number; lease: string; queued: number };
type Status = 'queued' | 'running' | 'failed' | 'ready' | 'expired';
const system = { type: 'system', job: 'kb.export' } as const;

function audit(tx: Tx, id: string, status: Status) {
  return writeAudit(tx, { action: 'kb.export_status', objectId: id, objectType: 'kb_export', diff: { status } });
}

async function claim(): Promise<Job | null> {
  return withActor(system, async (tx) => {
    const res = await tx.execute<Job>(sql`
      with next as (
        select export_id from hdk_exports where (status='queued' and next_attempt_on <= now()) or (status='running' and lease_until <= now())
        order by created_on, export_id limit 1 for update skip locked
      )
      update hdk_exports j set status='running', attempt=attempt+1, lease_id=${randomUUID()}::uuid, lease_until=now()+interval '10 minutes'
      from next where j.export_id=next.export_id returning j.export_id as id, actor_kind as "actorKind", requested_by as "requestedBy",
      org_id as "orgId", target, target_number::float8 as "targetNumber", locale, format, attempt, lease_id as lease,
      (select count(*)::int from hdk_exports q where q.status='queued' and q.export_id <> j.export_id) as queued`);
    const job = res.rows[0];
    if (job) await audit(tx, job.id, 'running');
    return job ?? null;
  });
}

async function withClaim(job: Job, work: (tx: Tx) => Promise<void>) {
  return withActor(system, async (tx) => {
    const held = await tx.execute(sql`select export_id from hdk_exports where export_id=${job.id} and lease_id=${job.lease} and status='running' for update`);
    if (!held.rows.length) return false;
    await work(tx);
    return true;
  });
}

async function reject(job: Job, retry: boolean) {
  await withClaim(job, async (tx) => {
    await getStorage().remove(fileKey(job.id));
    const status = retry && job.attempt < 3 ? 'queued' : 'failed';
    await tx.execute(sql`update hdk_exports set status=${status}, lease_id=null, lease_until=null,
      next_attempt_on=now()+interval '1 minute' where export_id=${job.id}`);
    await audit(tx, job.id, status);
  });
}

/** Одна попытка. Блокировка строки при записи файла исключает перезапись результата запоздавшим обработчиком. */
export async function processNextKbExport(): Promise<boolean> {
  const job = await claim();
  if (!job) return false;
  const started = performance.now();
  logEvent('info', 'kb.export_started', { format: job.format, attempt: job.attempt, queued: job.queued });
  try {
    const reader = await resolveExportReader(job);
    const source = reader && job.attempt <= 3 ? await exportSource(reader, job) : null;
    if (!source) {
      await reject(job, false);
      return true;
    }
    const format = formats[job.format];
    const file = job.format === 'pdf'
      ? await renderExportPdf(source.model, source.media)
      : await prepareTransferFile(job.format, source.model, source.media, readExportImage);
    const saved = await withClaim(job, async (tx) => {
      const key = fileKey(job.id);
      if (file instanceof Uint8Array) await getStorage().put(key, file, format.mime);
      else await getStorage().putParts(key, file.parts, file.size, format.mime);
      const numbers = source.model.articles.map((a) => a.number);
      await tx.execute(sql`update hdk_exports set status='ready', storage_key=${key}, expires_at=now()+interval '24 hours',
        lease_id=null, lease_until=null, manifest_hash=${source.fingerprint}, article_numbers=${sql.param(numbers)}::bigint[] where export_id=${job.id}`);
      await audit(tx, job.id, 'ready');
    });
    if (saved) logEvent('info', 'kb.export_ready', { format: job.format, bytes: file instanceof Uint8Array ? file.byteLength : file.size, articles: source.model.articles.length });
  } catch (error) {
    logEvent('warn', 'kb.export_attempt_failed', { format: job.format, attempt: job.attempt, reason: isHdkError(error) ? error.code : 'processing' });
    await reject(job, !isHdkError(error));
  } finally {
    logEvent('info', 'kb.export_duration', { format: job.format, ms: Math.round(performance.now() - started) });
  }
  return true;
}


/** При сбое удаления строка остаётся просроченной, недоступной для скачивания и будет подобрана снова. */
export async function expireKbExports() {
  return withActor(system, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`select export_id as id from hdk_exports where status='ready' and expires_at <= now()
      order by expires_at limit 32 for update skip locked`);
    for (const { id } of rows.rows) {
      await getStorage().remove(fileKey(id));
      await tx.execute(sql`update hdk_exports set status='expired', storage_key=null, manifest_hash=null, article_numbers=null where export_id=${id}`);
      await audit(tx, id, 'expired');
    }
    return rows.rows.length;
  });
}
