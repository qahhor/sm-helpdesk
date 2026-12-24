'use server';

import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { readFilters, taskHref } from './inbox';
import { getLocale } from 'next-intl/server';
import { isHdkError } from '@/modules/hdk/api/errors';
import { confirmVerified } from '@/modules/hdk/api/freshness';
import { requireStaffActor } from '@/modules/hdu/api';

// "Проверено" из группы "Проверка актуальности" (веха K2, задача 5; KB-21, SK7; решение 0213). Права (владелец с
// уровнем автора или публикующий), Zod и журнал проверяет модуль hdk (api/freshness.ts); действие возвращает на
// "Мои задачи" с итогом кодом.

export async function confirmVerifiedAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  let result = 'done=verified';
  try {
    await confirmVerified(staff, { number: String(form.get('number') ?? '').trim() });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code === 'forbidden' || error.code === 'not_found' ? error.code : 'invalid_input'}`;
  }
  const href = taskHref(readFilters(Object.fromEntries(new URLSearchParams(String(form.get('filters') ?? '')))));
  resultRedirect('/' + page + href + (href.includes('?') ? '&' : '?') + result);
}
