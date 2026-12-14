'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdaError, saveAiDailyLimit } from '@/modules/hda/api/settings';
import { isHdkError } from '@/modules/hdk/api/errors';
import { saveAiAuthoring } from '@/modules/hdk/api/ai-authoring';
import { saveAllowedDomains } from '@/modules/hdk/api/publish';
import { savePopularQueries } from '@/modules/hdk/api/popular-queries';
import { saveCurrentProductVersion } from '@/modules/hdk/api/screenshots';
import { requireStaffActor } from '@/modules/hdu/api';

// Раздел "Решения" настроек (план M5, задача 4; FR-SOL-04): домены, на которые решения могут ссылаться. Права, свежий
// вход и значения проверяет модуль hdk, итог показывается кодом в адресе страницы.

export async function saveAllowedDomainsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = `/${await getLocale()}/agent/settings/knowledge`;
  let invalid: string | null = null;
  try {
    const result = await saveAllowedDomains(staff, { text: String(form.get('domains') ?? '') });
    if (!result.ok) invalid = result.invalid;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    redirect(`${page}?error=${error.code}`);
  }
  redirect(invalid === null ? `${page}?done=saved` : `${page}?error=domain&value=${encodeURIComponent(invalid)}`);
}

/** Суточный предел вызовов AI (план M5, решение 13): администратор со свежим входом, запись в журнал. */
export async function saveAiLimitAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = `/${await getLocale()}/agent/settings/knowledge`;
  try {
    await saveAiDailyLimit(staff, { limit: String(form.get('limit') ?? '') });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    redirect(`${page}?error=${error.code === 'invalid_input' ? 'ai_limit' : error.code}`);
  }
  redirect(`${page}?done=ai_limit`);
}

/**
 * Текущая версия Smartup для напоминания о старых снимках (веха K5, задача 13; UX-W-19, ответ владельца 0245):
 * администратор со свежим входом, запись settings.changed. Пустое поле снимает настройку.
 */
export async function saveProductVersionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = `/${await getLocale()}/agent/settings/knowledge`;
  try {
    await saveCurrentProductVersion(staff, { version: String(form.get('version') ?? '') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    redirect(`${page}?error=${error.code === 'invalid_input' ? 'product_version' : error.code}`);
  }
  redirect(`${page}?done=product_version`);
}

/** Проверка качества и черновики статей с Claude (веха K5; kb.ai_authoring_enabled): администратор со свежим входом. */
export async function saveAiAuthoringAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = `/${await getLocale()}/agent/settings/knowledge`;
  try {
    await saveAiAuthoring(staff, { enabled: form.get('enabled') === 'on' });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    redirect(`${page}?error=${error.code}`);
  }
  redirect(`${page}?done=ai_authoring`);
}

/** "Часто ищут" на главной открытой справки (решение 0389 п. 29): администратор со свежим входом, фраза на строку. */
export async function savePopularQueriesAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = `/${await getLocale()}/agent/settings/knowledge`;
  try {
    await savePopularQueries(staff, { ru: String(form.get('ru') ?? ''), uz: String(form.get('uz') ?? ''), en: String(form.get('en') ?? '') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    redirect(`${page}?error=${error.code === 'invalid_input' ? 'popular_queries' : error.code}`);
  }
  redirect(`${page}?done=popular_queries`);
}
