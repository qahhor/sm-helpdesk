'use server';

import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { TEMPLATE_TYPES, type TemplateType } from '@/modules/hdk/api/constants';
import { isHdkError } from '@/modules/hdk/api/errors';
import { deleteTemplate, listTemplates, saveTemplate, templateDetail } from '@/modules/hdk/api/templates';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия экрана шаблонов статей (веха K1, задача 5; KB-31, UX-W-12; решение 0205). Права, данные и журнал аудита
// проверяет модуль hdk (api/templates.ts); действие собирает поля формы и открывает страницу заново с итогом кодом.

export type TemplateActionResult = { ok: true } | { ok: false; code: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Новый шаблон вида и языка: документ берётся из шаблона по умолчанию того же вида и языка (его управляющий потом
 * правит), без него один пустой абзац. После создания открывается правка шаблона.
 */
export async function createTemplateAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const rawType = String(form.get('type') ?? '');
  const rawLocale = String(form.get('locale') ?? '');
  const type = (TEMPLATE_TYPES as readonly string[]).includes(rawType) ? (rawType as TemplateType) : null;
  const locale = isLocale(rawLocale) ? rawLocale : null;
  if (!type || !locale) resultRedirect(`/${page}/agent/kb/templates?error=invalid_input`);
  let target: string;
  try {
    const [base] = (await listTemplates(staff, { type, locale })).filter((row) => row.isDefault);
    const doc = (base ? (await templateDetail(staff, { templateId: base.templateId }))?.doc : null) ?? { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'tplblank0001' } }] };
    const { templateId } = await saveTemplate(staff, { type, locale, name: String(form.get('name') ?? ''), doc });
    target = `/${page}/agent/kb/templates/${templateId}?done=created`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    target = `/${page}/agent/kb/templates?error=${error.code}`;
  }
  resultRedirect(target);
}

/** Сохранение названия, порядка и документа из редактора шаблона: итог кодом, страница не перезагружается. */
export async function saveTemplateAction(input: unknown): Promise<TemplateActionResult> {
  const staff = await requireStaffActor();
  try {
    await saveTemplate(staff, input);
    return { ok: true };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

/** Удаление шаблона (не по умолчанию): список шаблонов с итогом. */
export async function deleteTemplateAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const templateId = String(form.get('templateId') ?? '');
  let target = `/${page}/agent/kb/templates?done=deleted`;
  try {
    await deleteTemplate(staff, { templateId });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    target = UUID.test(templateId) ? `/${page}/agent/kb/templates/${templateId}?error=${error.code}` : `/${page}/agent/kb/templates?error=${error.code}`;
  }
  resultRedirect(target);
}
