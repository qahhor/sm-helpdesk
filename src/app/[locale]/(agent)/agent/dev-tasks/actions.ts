'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { requireStaffActor } from '@/modules/hdu/api';
import { isHdwError, setDevTaskStatus } from '@/modules/hdw/api';

// Смена статуса задачи со страницы "Задачи разработки" (HDW1, часть Е): то же действие модуля, что на странице
// обращения (роли FR-DEV, ручной режим, напоминание исполнителям при закрытии). Возвращает на ту же страницу списка.

const KNOWN_ERRORS = new Set(['forbidden', 'not_found', 'not_manual', 'invalid_input']);
const text = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === 'string' ? value : '';
};
/** Адрес списка с прежним отбором: только известные параметры, без адреса со стороны. */
const back = (form: FormData): URLSearchParams => {
  const params = new URLSearchParams();
  const state = text(form, 'state');
  if (state === 'open' || state === 'closed') params.set('state', state);
  const q = text(form, 'q').trim().slice(0, 60);
  if (q) params.set('q', q);
  return params;
};

export async function devTaskListStatusAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const params = back(form);
  const version = text(form, 'version').trim();
  try {
    await setDevTaskStatus(staff, { devTaskId: text(form, 'devTaskId'), status: text(form, 'status'), ...(version ? { version } : {}) });
    params.set('done', 'status');
  } catch (error) {
    if (!isHdwError(error)) throw error;
    params.set('error', KNOWN_ERRORS.has(error.code) ? error.code : 'invalid_input');
  }
  redirect(`/${await getLocale()}/agent/dev-tasks?${params.toString()}`);
}
