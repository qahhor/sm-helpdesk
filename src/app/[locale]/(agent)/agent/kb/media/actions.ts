'use server';

import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale } from 'next-intl/server';
import { isHdkError } from '@/modules/hdk/api/errors';
import { completeMedia, deleteMedia, listMedia, markMediaReplaced, type MediaItem, type MediaStatus, mediaStatus, type PresignedMedia, presignMedia, saveMediaMeta } from '@/modules/hdk/api/media';
import type { FileScanStatus } from '@/modules/hdk/pref';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия медиатеки (веха K1, задачи 4 и 8; KB-41, UX-W-18; решения 0204, 0208). Права, данные и журнал аудита
// проверяет модуль hdk (api/media.ts). Формы страницы получают итог в адресе; загрузка, выбор из медиатеки и размытая
// замена в окне снимка получают итог кодом. Поток А (вставка изображений из буфера) зовёт те же действия.

export type MediaActionResult<T = object> = ({ ok: true } & T) | { ok: false; code: string };

async function attempt<T extends object>(run: () => Promise<T>): Promise<MediaActionResult<T>> {
  try {
    return { ok: true, ...(await run()) };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function back(query: string): Promise<never> {
  const page = await getLocale();
  resultRedirect(`/${page}/agent/kb/media?${query}`);
}

export async function saveMediaMetaAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  let query = 'done=saved';
  try {
    await saveMediaMeta(staff, { mediaId: text(form, 'mediaId'), alt: { ru: text(form, 'alt_ru'), uz: text(form, 'alt_uz'), en: text(form, 'alt_en') }, productVersion: text(form, 'productVersion') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    query = `error=${error.code}`;
  }
  await back(query);
}

export async function deleteMediaAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  let query = 'done=deleted';
  try {
    await deleteMedia(staff, { mediaId: text(form, 'mediaId') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    query = `error=${error.code}`;
  }
  await back(query);
}

/** Ссылка на загрузку: { spaceCode } или { number } статьи, имя, тип, размер и хеш содержимого (повтор). */
export async function presignMediaAction(input: unknown): Promise<MediaActionResult<{ presigned: PresignedMedia }>> {
  const staff = await requireStaffActor();
  return attempt(async () => ({ presigned: await presignMedia(staff, input) }));
}

export async function completeMediaAction(input: unknown): Promise<MediaActionResult<{ status: FileScanStatus }>> {
  const staff = await requireStaffActor();
  return attempt(() => completeMedia(staff, input));
}

export async function mediaStatusAction(input: unknown): Promise<MediaActionResult<MediaStatus>> {
  const staff = await requireStaffActor();
  return attempt(() => mediaStatus(staff, input));
}

export async function listMediaAction(input: unknown): Promise<MediaActionResult<{ items: MediaItem[] }>> {
  const staff = await requireStaffActor();
  return attempt(async () => ({ items: await listMedia(staff, input) }));
}

export async function markReplacedAction(input: unknown): Promise<MediaActionResult> {
  const staff = await requireStaffActor();
  return attempt(async () => {
    await markMediaReplaced(staff, input);
    return {};
  });
}
