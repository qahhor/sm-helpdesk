'use server';

import { getLocale } from 'next-intl/server';
import type { Refusal } from '@/app/[locale]/(agent)/agent/kb/_flow/KeptForm';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { isHdkError } from '@/modules/hdk/api/errors';
import { addRedirect, deleteRedirect } from '@/modules/hdk/api/redirects';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия экрана прежних адресов (план HDK3, Ж2). Права, разбор адреса и журнал проверяет модуль hdk.

/** Отказ оставляет введённые адреса на месте. */
export async function addRedirectAction(_last: Refusal, form: FormData): Promise<Refusal> {
  const staff = await requireStaffActor();
  try {
    await addRedirect(staff, { from: String(form.get('from') ?? ''), to: String(form.get('to') ?? '') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { error: error.code };
  }
  resultRedirect(`/${await getLocale()}/agent/kb/redirects?done=added`);
}

export async function deleteRedirectAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  let result = 'done=deleted';
  try {
    await deleteRedirect(staff, { redirectId: String(form.get('redirectId') ?? '') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code}`;
  }
  resultRedirect(`/${await getLocale()}/agent/kb/redirects?${result}`);
}
