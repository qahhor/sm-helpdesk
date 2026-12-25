'use server';

import { getLocale } from 'next-intl/server';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { isHdkError } from '@/modules/hdk/api/errors';
import { deleteTag, saveTag } from '@/modules/hdk/api/tags';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия экрана тегов (план HDK3, Ж2). Права, повтор названия и журнал проверяет модуль hdk.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function run(action: (staff: Awaited<ReturnType<typeof requireStaffActor>>) => Promise<string>): Promise<never> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  let result: string;
  try {
    result = await action(staff);
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code}`;
  }
  resultRedirect(`/${page}/agent/kb/tags?${result}`);
}

export async function saveTagAction(form: FormData): Promise<void> {
  await run(async (staff) => {
    const [uz, en] = [text(form, 'name_uz'), text(form, 'name_en')];
    await saveTag(staff, { ...(text(form, 'tagId') ? { tagId: text(form, 'tagId') } : {}), name: { ru: text(form, 'name_ru'), ...(uz ? { uz } : {}), ...(en ? { en } : {}) } });
    return 'done=saved';
  });
}

export async function deleteTagAction(form: FormData): Promise<void> {
  await run(async (staff) => {
    await deleteTag(staff, { tagId: text(form, 'tagId') });
    return 'done=deleted';
  });
}
