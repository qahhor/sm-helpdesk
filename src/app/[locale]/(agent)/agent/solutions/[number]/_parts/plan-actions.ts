'use server';

import { getLocale } from 'next-intl/server';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { isHdkError } from '@/modules/hdk/api/errors';
import { sendToVerification, setOwner } from '@/modules/hdk/api/freshness';
import { scheduleArchive } from '@/modules/hdk/api/publish';
import { requireStaffActor } from '@/modules/hdu/api';

// Владелец, проверка актуальности и архив по дате (план HDK3, Ж1). Права и данные проверяет модуль hdk; страница
// открывается заново с итогом кодом рядом с формой.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function run(form: FormData, action: (staff: Awaited<ReturnType<typeof requireStaffActor>>, number: string) => Promise<string>): Promise<never> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const number = /^\d{1,12}$/.test(text(form, 'number')) ? text(form, 'number') : '';
  let result: string;
  try {
    result = await action(staff, number);
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = error.code;
  }
  resultRedirect(`/${page}/agent/solutions/${number}?plan=${result}#kb-plan`);
}

export async function setOwnerAction(form: FormData): Promise<void> {
  await run(form, async (staff, number) => {
    await setOwner(staff, { number, ownerId: text(form, 'ownerId') });
    return 'owner';
  });
}

export async function verifyArticleAction(form: FormData): Promise<void> {
  await run(form, async (staff, number) => ((await sendToVerification(staff, { number })).marked ? 'verify' : 'verifySame'));
}

/** Дата из поля это день по Ташкенту: статья уходит в архив в его начале. Кнопка "Снять дату" передаёт clear. */
export async function scheduleArchiveAction(form: FormData): Promise<void> {
  await run(form, async (staff, number) => {
    const clear = form.get('clear') !== null;
    const day = text(form, 'archiveOn');
    const replacement = text(form, 'replacedBy').replace(/^#/, '');
    await scheduleArchive(staff, { number, archiveAt: clear ? null : `${day}T00:00:00+05:00`, replacedBy: clear || !replacement ? null : replacement });
    return clear ? 'archiveClear' : 'archive';
  });
}
