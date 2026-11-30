import 'server-only';
import { and, eq } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { getStorage } from '@/modules/hdc/api';
import { logEvent } from '@/lib/log';
import { getOcrEngine } from '../ocr';
import { ocrFindings } from '../ocr/findings';
import { MEDIA_MAX_BYTES, MEDIA_STORED_PREFIXES, type OcrStatus } from '../pref';
import { kbMedia } from '../schema';
import { mediaByIdTx } from './media';

// Модуль hdk, слой core: поиск персональных данных на снимке (задача kb.ocr; веха K1, задача 8; UX-W-18, K-T10;
// решение 0208). Только в фоновом процессе и только после антивируса: снимок читается из постоянного места хранилища,
// распознаётся локальным движком и никуда не уходит. Распознанный текст живёт только в памяти задачи: в базе остаются
// вид находки и прямоугольник. Движок выключен (OCR=off): снимок получает skipped.

async function readStored(key: string, size: number): Promise<Uint8Array> {
  const { body } = await getStorage().stream(key);
  const bytes = new Uint8Array(await new Response(body).arrayBuffer());
  if (bytes.byteLength !== size) throw new Error('hdk: размер снимка не совпал');
  return bytes;
}

/** Задача kb.ocr. null: строки нет; иначе итог для снимка (повтор по уже проверенному снимку ничего не меняет). */
export async function recognizeMedia(actor: SystemActor, mediaId: string): Promise<OcrStatus | null> {
  const row = await withActor(actor, (tx) => mediaByIdTx(tx, mediaId));
  if (!row) return null;
  if (row.ocrStatus !== 'pending' || row.scanStatus !== 'clean') return row.ocrStatus;
  const engine = getOcrEngine();
  let status: OcrStatus;
  let findings: ReturnType<typeof ocrFindings> = [];
  if (!engine || row.size > MEDIA_MAX_BYTES || !MEDIA_STORED_PREFIXES.some((prefix) => row.storageKey.startsWith(prefix))) {
    status = 'skipped';
  } else {
    try {
      findings = ocrFindings(await engine.recognize(await readStored(row.storageKey, row.size), row.mime));
      status = findings.length > 0 ? 'found' : 'clean';
    } catch (error) {
      // В журнал только имя движка и причина, без текста снимка.
      logEvent('warn', 'kb.ocr_failed', {
        mediaId,
        engine: engine.name,
        reason: error instanceof Error ? error.message : String(error),
      });
      status = 'failed';
    }
  }
  await withActor(actor, (tx) =>
    tx
      .update(kbMedia)
      .set({ ocrStatus: status, ocrFindings: findings })
      .where(and(eq(kbMedia.mediaId, mediaId), eq(kbMedia.ocrStatus, 'pending'))),
  );
  return status;
}
