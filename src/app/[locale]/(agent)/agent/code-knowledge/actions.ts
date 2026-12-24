'use server';

import { restoreDesk } from './desk';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdaError } from '@/modules/hda/api/agent-admin';
import { approveCodeEntry, approveModuleNote, editCodeEntry, rejectCodeEntry, rejectModuleNote } from '@/modules/hda/api/code-knowledge';
import { CODE_TEMPLATE_LOCALES } from '@/modules/hda/api/constants';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия раздела "Знания из кода" (веха M8c, задача 4; FR-CODE-03, 13; план M8c, решения 9, 14, 26): утвердить,
// отклонить, править запись каталога; применить или отклонить заметку о модуле. Права, проверку данных и журнал
// аудита делает модуль hda; итог кодом в адресе страницы.

const text = (form: FormData, name: string) => String(form.get(name) ?? '');

async function run(form: FormData, path: string, done: string, action: () => Promise<void>): Promise<never> {
  const locale = await getLocale();
  let status = `done=${done}`;
  try {
    await action();
  } catch (error) {
    if (!isHdaError(error)) throw error;
    status = `error=${error.code}`;
  }
  const target = restoreDesk(text(form, 'context'), path);
  const find = path === '/agent/code-knowledge/modules' ? text(form, 'find').trim().slice(0, 120) : '';
  const href = find ? target + (target.includes('?') ? '&' : '?') + new URLSearchParams({ find }) : target;
  redirect(`/${locale}${href}${href.includes('?') ? '&' : '?'}${status}`);
}

export async function approveEntryAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const key = text(form, 'key');
  await run(form, `/agent/code-knowledge/${encodeURIComponent(key)}`, 'approved', () => approveCodeEntry(staff, { key, version: text(form, 'version') }));
}

export async function rejectEntryAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const key = text(form, 'key');
  const reason = text(form, 'reason').trim();
  await run(form, `/agent/code-knowledge/${encodeURIComponent(key)}`, 'rejected', () => rejectCodeEntry(staff, { key, version: text(form, 'version'), ...(reason ? { reason } : {}) }));
}

export type EditEntryState = { error: string | null };

/**
 * Правка записи каталога (HDA1, часть Е, находка У2): ошибка возвращается в форму, ввод остаётся в полях (форма
 * отправляется submitKept). Успех: страница записи с итогом "edited".
 */
export async function editEntryState(_prev: EditEntryState, form: FormData): Promise<EditEntryState> {
  const staff = await requireStaffActor();
  const key = text(form, 'key');
  const templates = Object.fromEntries(CODE_TEMPLATE_LOCALES.flatMap((locale) => (text(form, `template_${locale}`).trim() ? [[locale, text(form, `template_${locale}`)]] : [])));
  const whatToCheck = text(form, 'whatToCheck')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  try {
    await editCodeEntry(staff, { key, version: text(form, 'version'), conditions: text(form, 'conditions'), userCause: text(form, 'userCause'), whatToCheck, kind: text(form, 'kind'), templates });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return { error: error.code };
  }
  const href = restoreDesk(text(form, 'context'), `/agent/code-knowledge/${encodeURIComponent(key)}`);
  redirect(`/${await getLocale()}${href}${href.includes('?') ? '&' : '?'}done=edited`);
}

export async function approveModuleAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  await run(form, '/agent/code-knowledge/modules', 'approved', () => approveModuleNote(staff, { code }));
}

export async function rejectModuleAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  await run(form, '/agent/code-knowledge/modules', 'rejected', () => rejectModuleNote(staff, { code }));
}
