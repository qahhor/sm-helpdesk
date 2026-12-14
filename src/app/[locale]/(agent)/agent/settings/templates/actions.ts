'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isHdrError, saveTemplate } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';

// Сохранение шаблона ответа (FR-AG-06). Права и данные проверяет модуль hdr. Удача: переход на экран с итогом.
// Ошибка: введённое возвращается в форму вместе с ошибкой у поля (план HDR1, Б): длинные тексты шаблона не пропадают.

const text = (form: FormData, name: string) => String(form.get(name) ?? '');

/** Введённые значения формы шаблона: остаются в полях после ошибки. */
export type TemplateValues = { shortcut: string; title: string; bodyRu: string; bodyUz: string; bodyEn: string; moduleId: string; isEnabled: boolean };
export type TemplateField = 'shortcut' | 'title' | 'bodyRu';
export type TemplateFormState = {
  values?: TemplateValues;
  /** Текст ошибки над формой. */
  error?: string;
  /** Поля с ошибкой: отмечаются aria-invalid и ссылаются на текст ошибки. */
  fields?: TemplateField[];
  /** Вход старше 15 минут: рядом с ошибкой кнопка "Войти заново". */
  reauth?: boolean;
};

const valuesOf = (form: FormData): TemplateValues => ({
  shortcut: text(form, 'shortcut'),
  title: text(form, 'title'),
  bodyRu: text(form, 'bodyRu'),
  bodyUz: text(form, 'bodyUz'),
  bodyEn: text(form, 'bodyEn'),
  moduleId: text(form, 'moduleId').trim(),
  isEnabled: form.get('isEnabled') === 'on',
});

/** Поле схемы модуля hdr в поле формы: у текста ошибку показывает поле русского текста, он обязателен. */
const FIELD: Record<string, TemplateField> = { shortcut: 'shortcut', title: 'title', body: 'bodyRu' };

export async function saveTemplateAction(_previous: TemplateFormState, form: FormData): Promise<TemplateFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent.settings.templates.errors');
  const page = `/${await getLocale()}/agent/settings/templates`;
  const values = valuesOf(form);
  const templateId = text(form, 'templateId').trim();
  try {
    await saveTemplate(staff, {
      ...(templateId ? { templateId } : {}),
      shortcut: values.shortcut,
      title: values.title,
      body: { ru: values.bodyRu, uz: values.bodyUz, en: values.bodyEn },
      moduleId: values.moduleId || null,
      isEnabled: values.isEnabled,
    });
  } catch (error) {
    if (!isHdrError(error)) throw error;
    if (error.code === 'stale_session') return { values, error: t('stale_session'), reauth: true };
    if (error.code === 'shortcut_taken') return { values, error: t('shortcut_taken'), fields: ['shortcut'] };
    if (error.code === 'invalid_input') {
      const fields = [...new Set(error.fields.flatMap((field) => (FIELD[field] ? [FIELD[field]] : [])))];
      return { values, error: fields.length > 0 ? fields.map((field) => t(`fields.${field}`)).join(' ') : t('invalid_input'), fields };
    }
    return { values, error: t(error.code === 'forbidden' || error.code === 'not_found' ? error.code : 'invalid_input') };
  }
  redirect(`${page}?done=saved`);
}
