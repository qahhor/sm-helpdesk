'use server';

import type { Refusal } from '@/app/[locale]/(agent)/agent/kb/_flow/KeptForm';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale } from 'next-intl/server';
import { LOCALES } from '@/i18n/locales';
import { isHdkError } from '@/modules/hdk/api/errors';
import { deleteGlossaryTerm, saveGlossaryTerm } from '@/modules/hdk/api/glossary';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия экрана глоссария статей (веха K5, поток Б, задача 5; KB-40; решение 0241). Права, данные и журнал аудита
// проверяет модуль hdk (api/glossary.ts); действие собирает поля формы и открывает страницу заново с итогом кодом.
// Варианты приходят текстом, по одному в строке.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const field = (form: FormData, name: string) => String(form.get(name) ?? '');
const lines = (form: FormData, name: string) => field(form, name).split(/\r?\n/u);

/** Новый термин или правка термина: список глоссария с итогом. Неверный ввод и повтор термина форма показывает у себя, ввод цел. */
export async function saveGlossaryAction(_last: Refusal, form: FormData): Promise<Refusal> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const termId = field(form, 'termId');
  const input = {
    ...(termId ? { termId } : {}),
    terms: Object.fromEntries(LOCALES.map((locale) => [locale, field(form, `term_${locale}`)])),
    forbidden: Object.fromEntries(LOCALES.map((locale) => [locale, lines(form, `forbidden_${locale}`)])),
    allowed: Object.fromEntries(LOCALES.map((locale) => [locale, lines(form, `allowed_${locale}`)])),
    note: field(form, 'note'),
  };
  let target = `/${page}/agent/kb/glossary?done=${termId ? 'saved' : 'created'}`;
  try {
    await saveGlossaryTerm(staff, input);
  } catch (error) {
    if (!isHdkError(error)) throw error;
    if (error.code === 'invalid_input' || error.code === 'conflict') return { error: error.code };
    target = `/${page}/agent/kb/glossary?error=${error.code}${UUID.test(termId) ? `&edit=${termId}` : ''}#glossary-form`;
  }
  resultRedirect(target);
}

/** Удаление термина: список глоссария с итогом. */
export async function deleteGlossaryAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  let target = `/${page}/agent/kb/glossary?done=deleted`;
  try {
    await deleteGlossaryTerm(staff, { termId: field(form, 'termId') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    target = `/${page}/agent/kb/glossary?error=${error.code}`;
  }
  resultRedirect(target);
}
