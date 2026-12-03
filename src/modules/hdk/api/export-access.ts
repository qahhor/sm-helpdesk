import 'server-only';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { withActor } from '@/db/with-actor';
import { getStorage, StorageObjectMissingError } from '@/modules/hdc/api';
import { resolveExportReader } from '@/modules/hdu/api/export-reader';
import { fileKey, formats } from '../core/export-file-info';
import { exportSource, type ExportReader, type ExportTarget } from '../core/export-source';

type RecordRow = ExportTarget & { id: string; actorKind: 'client' | 'staff'; requestedBy: string; orgId: string | null;
  format: keyof typeof formats; status: 'queued' | 'running' | 'failed' | 'ready' | 'expired';
  expiresAt: Date | string | null; hash: string | null; numbers: string[] | null };

async function findJob(actor: ExportReader, id: string, ownerOnly: boolean) {
  if (!z.uuid().safeParse(id).success) return null;
  return withActor(actor, async (tx) => {
    const rows = await tx.execute<RecordRow>(sql`
      select export_id as id, requested_by as "requestedBy", actor_kind as "actorKind", org_id as "orgId", target,
        target_number::float8 as "targetNumber", locale, format, case when status='ready' and expires_at <= now() then 'expired' else status end as status,
        expires_at as "expiresAt", manifest_hash as hash, article_numbers as numbers
      from hdk_exports where export_id=${id} and (
        ${!ownerOnly} or (requested_by=app.user_id() and actor_kind=app.actor_type() and org_id is not distinct from app.org_id())
      )`);
    return rows.rows[0] ?? null;
  });
}

export async function getKbExportStatus(actor: ExportReader, id: string) {
  const job = await findJob(actor, id, false);
  return job && { exportId: job.id, status: job.status, format: job.format, expiresAt: job.expiresAt };
}

export async function downloadKbExport(actor: ExportReader, id: string) {
  const job = await findJob(actor, id, true);
  if (!job || job.status !== 'ready' || !job.numbers || !job.expiresAt) return null;
  const reader = await resolveExportReader(job);
  const source = reader && await exportSource(reader, job, job.numbers.map(Number));
  if (!source || source.fingerprint !== job.hash || new Date(job.expiresAt).getTime() <= Date.now()) return null;
  const format = formats[job.format];
  try {
    const { body } = await getStorage().stream(fileKey(id));
    return { body, mime: format.mime, filename: `${source.model.title}.${format.ext}` };
  } catch (error) {
    if (error instanceof StorageObjectMissingError) return null;
    throw error;
  }
}
