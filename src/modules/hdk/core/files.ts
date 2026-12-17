import 'server-only';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { logEvent } from '@/lib/log';
import { getStorage, type QuarantineResult, writeAudit } from '@/modules/hdc/api';
import { errorCodeOf } from '../error';
import { IMAGE_SIZE_HEAD_BYTES, imageSize } from '../image-size';
import type { FileScanStatus } from '../pref';
import { kbMedia } from '../schema';
import { mediaByIdTx, type MediaRow } from './media';

// Модуль hdk, слой core: проверка изображения медиатеки (задача kb.scan; план M5, решения 13 и 16; веха K1, задача 4).
// Тот же порядок, что у вложений обращений (решение 0027): настоящий тип по первым байтам, затем антивирус по тому же
// чтению, перенос из карантина в files/kb/media/{media_id} только прочитанной версии. Принимаются только PNG, JPEG и WebP.
// После "чист" ширина и высота читаются из начала уже перенесённого файла. Транзакции и системного актора открывает
// слой api (api/media.ts, api/files.ts; HDK1 К9), здесь только функции *Tx и чтение начала файла.

/** Первые bytes байт файла хранилища: размеры изображения. Сбой чтения: пусто (размеры не обязательны). */
async function headOf(key: string, bytes: number): Promise<Uint8Array | null> {
  try {
    const { body } = await getStorage().stream(key);
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < bytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.byteLength;
    }
    await reader.cancel().catch(() => {});
    const head = new Uint8Array(Math.min(total, bytes));
    let at = 0;
    for (const chunk of chunks) {
      const part = chunk.subarray(0, Math.min(chunk.byteLength, head.length - at));
      head.set(part, at);
      at += part.byteLength;
      if (at >= head.length) break;
    }
    return head;
  } catch (error) {
    logEvent('warn', 'kb.media_head_failed', { code: errorCodeOf(error) });
    return null;
  }
}

/** Ширина и высота чистого изображения из начала перенесённого файла; иначе null. */
export async function cleanImageSize(row: MediaRow, result: QuarantineResult): Promise<{ width: number; height: number } | null> {
  return result.scanStatus === 'clean' ? await headOf(result.storageKey, IMAGE_SIZE_HEAD_BYTES).then((head) => (head ? imageSize(head, row.mime) : null)) : null;
}

/** Итог проверки в строку медиатеки (только из pending); заражённый файл пишется в журнал той же транзакцией. */
export async function finishScanTx(tx: Tx, row: MediaRow, result: QuarantineResult, size: { width: number; height: number } | null): Promise<FileScanStatus> {
  const columns =
    result.scanStatus === 'clean'
      ? {
          scanStatus: result.scanStatus,
          storageKey: result.storageKey,
          ...(result.sha256 ? { sha256: result.sha256 } : {}),
          ...(size ? { width: size.width, height: size.height } : {}),
        }
      : { scanStatus: result.scanStatus };
  const signature = result.scanStatus === 'infected' ? result.signature : null;
  const updated = await tx
    .update(kbMedia)
    .set(columns)
    .where(and(eq(kbMedia.mediaId, row.mediaId), eq(kbMedia.scanStatus, 'pending')))
    .returning({ scanStatus: kbMedia.scanStatus });
  if (updated.length === 0) return (await mediaByIdTx(tx, row.mediaId))?.scanStatus ?? result.scanStatus;
  if (result.scanStatus === 'infected')
    await writeAudit(tx, {
      action: 'solution.file_infected',
      objectType: 'solution_file',
      objectId: row.mediaId,
      diff: { spaceId: row.spaceId, signature },
    });
  return result.scanStatus;
}

/** Обход: строки pending старше срока становятся "не принят" (пачкой, занятые другим процессом пропускаются). */
export async function rejectStuckFilesTx(tx: Tx, before: Date, limit: number): Promise<string[]> {
  const rows = await tx
      .update(kbMedia)
      .set({ scanStatus: 'rejected' })
      .where(
        inArray(
          kbMedia.mediaId,
          tx
            .select({ mediaId: kbMedia.mediaId })
            .from(kbMedia)
            .where(and(eq(kbMedia.scanStatus, 'pending'), lt(kbMedia.createdOn, before)))
            .orderBy(kbMedia.createdOn)
            .limit(limit)
            .for('update', { skipLocked: true }),
        ),
      )
      .returning({ mediaId: kbMedia.mediaId });
  return rows.map((row) => row.mediaId);
}

/** Обход: строки pending, созданные раньше срока. */
export async function pendingFilesTx(tx: Tx, before: Date, limit: number): Promise<{ id: string; createdOn: Date }[]> {
  return tx
      .select({ id: kbMedia.mediaId, createdOn: kbMedia.createdOn })
      .from(kbMedia)
      .where(and(eq(kbMedia.scanStatus, 'pending'), lt(kbMedia.createdOn, before)))
      .orderBy(kbMedia.createdOn)
      .limit(limit);
}

/**
 * Уборка (задача 8): снимок, заменённый размытым раньше срока, без использований в версиях и копиях удаляется вместе с
 * файлом хранилища. Строка уходит первой: файл без строки никто не отдаст, а сбой удаления файла не возвращает строку.
 * Возвращает удалённые строки: файлы хранилища удаляет вызывающий после фиксации транзакции.
 */
export async function removeReplacedMediaTx(tx: Tx, before: Date, limit: number): Promise<{ storageKey: string; mediaId: string }[]> {
  const rows = await tx
    .delete(kbMedia)
    .where(
      inArray(
        kbMedia.mediaId,
        tx
          .select({ mediaId: kbMedia.mediaId })
          .from(kbMedia)
          .where(
            and(
              lt(kbMedia.replacedOn, before),
              sql`not exists (select 1 from hdk_media_usages u where u.media_id = hdk_media.media_id)`,
              sql`not exists (select 1 from hdk_published p where hdk_media.media_id = any(p.file_ids))`,
            ),
          )
          .orderBy(kbMedia.replacedOn)
          .limit(limit)
          .for('update', { skipLocked: true }),
      ),
    )
    .returning({ storageKey: kbMedia.storageKey, mediaId: kbMedia.mediaId, spaceId: kbMedia.spaceId, fileName: kbMedia.fileName });
  // Журнал от системы той же транзакцией (решение 0218, находка B4): удаление уборкой видно, как удаление сотрудником.
  for (const row of rows) await writeAudit(tx, { action: 'kb.media_deleted', objectType: 'kb_media', objectId: row.mediaId, diff: { spaceId: row.spaceId, fileName: row.fileName, sweep: true } });
  return rows;
}
