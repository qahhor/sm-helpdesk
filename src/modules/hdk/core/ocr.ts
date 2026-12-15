import 'server-only';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { getStorage } from '@/modules/hdc/api';
import { logEvent } from '@/lib/log';
import { getOcrEngine } from '../ocr';
import { ocrFindings } from '../ocr/findings';
import { MEDIA_MAX_BYTES, MEDIA_STORED_PREFIXES, type OcrStatus } from '../pref';
import { kbMedia } from '../schema';
import type { MediaRow } from './media';

// Модуль hdk, слой core: поиск персональных данных на снимке (задача kb.ocr; веха K1, задача 8; UX-W-18, K-T10;
// решение 0208). Только в фоновом процессе и только после антивируса: снимок читается из постоянного места хранилища,
// распознаётся локальным движком и никуда не уходит. Распознанный текст живёт только в памяти задачи: в базе остаются
// вид находки и прямоугольник. Движок выключен (OCR=off): снимок получает skipped. Транзакции открывает слой api
// (recognizeMediaJob в api/media.ts; HDK1 К9).

async function readStored(key: string, size: number): Promise<Uint8Array> {
  const { body } = await getStorage().stream(key);
  const bytes = new Uint8Array(await new Response(body).arrayBuffer());
  if (bytes.byteLength !== size) throw new Error('hdk: размер снимка не совпал');
  return bytes;
}

/** Распознавание проверенного снимка в памяти задачи: итог и находки без текста. */
export async function recognizeStored(row: MediaRow): Promise<{ status: OcrStatus; findings: ReturnType<typeof ocrFindings> }> {
  const engine = getOcrEngine();
  if (!engine || row.size > MEDIA_MAX_BYTES || !MEDIA_STORED_PREFIXES.some((prefix) => row.storageKey.startsWith(prefix))) return { status: 'skipped', findings: [] };
  try {
    const findings = ocrFindings(await engine.recognize(await readStored(row.storageKey, row.size), row.mime));
    return { status: findings.length > 0 ? 'found' : 'clean', findings };
  } catch (error) {
    // В журнал только имя движка и причина, без текста снимка.
    logEvent('warn', 'kb.ocr_failed', {
      mediaId: row.mediaId,
      engine: engine.name,
      reason: error instanceof Error ? error.message : String(error),
    });
    return { status: 'failed', findings: [] };
  }
}

/** Итог распознавания в строку медиатеки; повтор по уже проверенному снимку ничего не меняет. */
export async function saveOcrTx(tx: Tx, mediaId: string, status: OcrStatus, findings: ReturnType<typeof ocrFindings>): Promise<void> {
  await tx
    .update(kbMedia)
    .set({ ocrStatus: status, ocrFindings: findings })
    .where(and(eq(kbMedia.mediaId, mediaId), eq(kbMedia.ocrStatus, 'pending')));
}
