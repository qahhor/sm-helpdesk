import 'server-only';
import { and, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { getStorage } from '@/modules/hdc/api';
import { HdtError } from '../error';
import { attachments } from '../schema';
import { quarantineKey } from '../util';

// Модуль hdt, слой core: файлы входящих писем и сообщений каналов (FR-EM-08, CH-18). Загрузка до транзакции разбора
// (аудит 23.11.2026, находка P10): строки вложений без обращения и файлы в карантине. Прикрепление в транзакции
// разбора, проверку антивирусом ставит вызывающий после фиксации (attachment.scan).

export type IntakeFile = { fileName: string; mime: string; data: Uint8Array };

/**
 * Порядок как у загрузки из браузера: строка, файл, затем прикрепление к обращению. Сбой после загрузки оставляет
 * строку без обращения: её вместе с файлом убирает суточная очистка загрузок (sweepAttachments).
 */
export async function stageFiles(actor: SystemActor, owner: { orgId: string; uploaderId: string }, files: IntakeFile[]): Promise<string[]> {
  if (files.length === 0) return [];
  const ids = await withActor(actor, async (tx) => {
    const created: string[] = [];
    for (const file of files) {
      // Ключ строится из идентификатора строки, как у загрузки из браузера (insertUpload).
      const result = await tx.execute<{ attachment_id: string }>(sql`
        insert into hdt_attachments (attachment_id, org_id, uploader_id, storage_key, file_name, mime, size, scan_status)
        select id, ${owner.orgId}::uuid, ${owner.uploaderId}::uuid, 'quarantine/' || id, ${file.fileName}, ${file.mime}, ${file.data.byteLength}, 'pending'
          from (select uuidv7() as id) as generated
        returning attachment_id`);
      const id = result.rows[0]?.attachment_id;
      if (!id) throw new Error('hdt: вложение не создано');
      created.push(id);
    }
    return created;
  });
  // Убрать строки сразу при сбое нельзя: политика базы разрешает удалять только неприкреплённые строки старше суток.
  for (const [index, file] of files.entries()) await getStorage().put(quarantineKey(ids[index] as string), file.data, file.mime);
  return ids;
}

/** Прикрепляет загрузки к обращению и сообщению в транзакции разбора. */
export async function attachStagedTx(tx: Tx, target: { ticketId: string; messageId: string | null }, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const attached = await tx
    .update(attachments)
    .set({ ticketId: target.ticketId, messageId: target.messageId })
    .where(and(inArray(attachments.attachmentId, ids), isNull(attachments.ticketId)))
    .returning({ attachmentId: attachments.attachmentId });
  // Чужая или уже прикреплённая загрузка: отказ "не найдено" вместо ошибки 500 (HDT1, К8; решение 0554).
  if (attached.length !== ids.length) throw new HdtError('not_found');
  return ids;
}
