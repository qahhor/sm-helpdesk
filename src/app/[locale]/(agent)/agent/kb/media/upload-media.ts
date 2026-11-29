import type { OcrFinding } from '@/modules/hdk/pref';
import { completeMediaAction, mediaStatusAction, presignMediaAction } from './actions';

// Загрузка изображения в медиатеку из браузера (веха K1, задачи 4 и 8; решения 0204, 0208): хеш содержимого для
// повтора, подписанная ссылка, файл прямо в хранилище, "загрузка завершена", ожидание антивируса. waitForFindings ждёт
// поиск персональных данных на снимке. Этим же путём вставка изображения из буфера (поток А, paste-images.ts) кладёт
// файл в медиатеку: uploadMedia(file, { number }, имя) и затем insertImage({ fileId: mediaId, alt }).

const POLL_MS = 1000;
const POLL_LIMIT = 60;
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export type MediaTarget = { spaceCode: string } | { number: number };
export type UploadedMedia = { mediaId: string; reused: boolean } | { error: string };

async function sha256(blob: Blob): Promise<string | undefined> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

/** Загрузка до "чист". Такое же проверенное изображение уже видно сотруднику: возвращается оно (reused). */
export async function uploadMedia(blob: Blob, target: MediaTarget, fileName: string): Promise<UploadedMedia> {
  const hash = await sha256(blob);
  const presigned = await presignMediaAction({ ...target, fileName, mime: blob.type, size: blob.size, ...(hash ? { sha256: hash } : {}) });
  if (!presigned.ok) return { error: presigned.code };
  if (presigned.presigned.reused) return { mediaId: presigned.presigned.mediaId, reused: true };
  const { mediaId, url, headers } = presigned.presigned;
  const put = await fetch(url, { method: 'PUT', headers, body: blob });
  if (!put.ok) return { error: 'failed' };
  const completed = await completeMediaAction({ mediaId });
  if (!completed.ok) return { error: completed.code };
  for (let i = 0; i < POLL_LIMIT; i++) {
    const state = await mediaStatusAction({ mediaId });
    if (!state.ok) return { error: state.code };
    if (state.status === 'clean') return { mediaId, reused: false };
    if (state.status !== 'pending') return { error: state.status };
    await wait(POLL_MS);
  }
  return { error: 'scan_timeout' };
}

/** Находки персональных данных на проверенном снимке; поиск выключен, не удался или не успел: пусто. */
export async function waitForFindings(mediaId: string, limit = 20): Promise<OcrFinding[]> {
  for (let i = 0; i < limit; i++) {
    const state = await mediaStatusAction({ mediaId });
    if (!state.ok) return [];
    if (state.ocrStatus !== 'pending') return state.ocrStatus === 'found' ? state.findings : [];
    await wait(POLL_MS);
  }
  return [];
}
