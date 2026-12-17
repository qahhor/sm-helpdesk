'use server';

import { randomBytes } from 'node:crypto';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale, getTranslations } from 'next-intl/server';
import { articleTemplate } from '@/modules/hdk/api/doc';
import { isHdkError } from '@/modules/hdk/api/errors';
import { draftFromGap, setGapStatus } from '@/modules/hdk/api/gaps';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия экрана "Пробелы в знаниях" (веха K4, задача 5; KB-26; решение 0235): "Не нужно", "Вернуть в открытые" и
// "Создать". Права (уровень 3 хотя бы в одном пространстве, для черновика ещё уровень автора в "Для клиентов"), Zod и
// журнал аудита проверяет и пишет модуль hdk (api/gaps.ts). Действие возвращает на список с итогом кодом и теми же
// фильтрами, "Создать" открывает редактор черновика.

const CODES = ['forbidden', 'not_found', 'conflict'];
/** Фильтры списка из скрытого поля формы: только свои параметры, без чужих адресов. */
function backQuery(form: FormData): URLSearchParams {
  const from = new URLSearchParams(String(form.get('back') ?? '').slice(0, 300));
  const query = new URLSearchParams();
  for (const name of ['source', 'module', 'period', 'status']) {
    const value = from.get(name);
    if (value && /^[a-z0-9_-]{1,40}$/i.test(value)) query.set(name, value);
  }
  return query;
}
const errorCode = (error: unknown): string => {
  if (!isHdkError(error)) throw error;
  return CODES.includes(error.code) ? error.code : 'invalid_input';
};
/** Идентификатор блока запасной заготовки: 16 знаков base64url. */
const newBlockId = () => randomBytes(12).toString('base64url');

export async function setGapStatusAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const query = backQuery(form);
  const status = String(form.get('status') ?? '');
  try {
    await setGapStatus(staff, { gapId: String(form.get('gapId') ?? ''), status });
    query.set('done', status === 'open' ? 'open' : 'closed');
  } catch (error) {
    query.set('error', errorCode(error));
  }
  resultRedirect(`/${page}/agent/kb/gaps?${query}`);
}

export async function draftFromGapAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const query = backQuery(form);
  const g = await getTranslations('agent.kb.gaps');
  // Запасная заготовка решения из подписей интерфейса: если строки шаблона по умолчанию нет (как у "Новой статьи").
  const labels = await getTranslations('agent.solutions.template');
  let target: string;
  try {
    const { number } = await draftFromGap(staff, {
      gapId: String(form.get('gapId') ?? ''),
      noteLead: g('noteLead'),
      doc: articleTemplate('solution', { what: labels('what'), why: labels('why'), do: labels('do') }, newBlockId),
    });
    target = `/${page}/agent/solutions/${number}`;
  } catch (error) {
    query.set('error', errorCode(error));
    target = `/${page}/agent/kb/gaps?${query}`;
  }
  resultRedirect(target);
}
