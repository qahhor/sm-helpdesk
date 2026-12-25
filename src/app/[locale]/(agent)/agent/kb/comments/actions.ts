'use server';

import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale } from 'next-intl/server';
import type { Refusal } from '@/app/[locale]/(agent)/agent/kb/_flow/KeptForm';
import { listQuery } from '@/lib/list-search';
import { listCursorParam } from '@/modules/hdk/api/constants';
import { moderateComment } from '@/modules/hdk/api/comments';
import { isHdkError } from '@/modules/hdk/api/errors';
import { requireStaffActor } from '@/modules/hdu/api';

// Решение модератора по комментарию клиента (веха K3, задача В2; KB-60; решение 0232). Сессию проверяет
// requireStaffActor; данные (Zod), уровень 3 в пространстве статьи и журнал в той же транзакции проверяет и пишет
// модуль hdk (api/comments.ts). Действие возвращает на очередь с итогом кодом.

/** Очередь с тем же поиском и страницей: решение по комментарию не возвращает к началу списка. */
async function queueHref(form: FormData, result: string): Promise<string> {
  const find = listQuery({ find: form.get('find') });
  const after = listCursorParam(form.get('after'), 'uuid');
  const query = new URLSearchParams({ ...(find ? { find } : {}), ...(after ? { after } : {}) }).toString();
  return `/${await getLocale()}/agent/kb/comments?${result}${query ? `&${query}` : ''}`;
}

export async function publishCommentAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  let result = 'done=published';
  try {
    await moderateComment(staff, { commentId: String(form.get('commentId') ?? ''), decision: 'published' });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code === 'forbidden' || error.code === 'not_found' || error.code === 'conflict' ? error.code : 'invalid_input'}`;
  }
  resultRedirect(await queueHref(form, result));
}

/**
 * Отклонение после вопроса (план HDK3, Ж3; HDK2 У16 и У20). Непринятая причина остаётся в поле; если решать больше нечего
 * (комментарий уже решён или закрыт от сотрудника), очередь открывается заново.
 */
export async function rejectCommentAction(_last: Refusal, form: FormData): Promise<Refusal> {
  const staff = await requireStaffActor();
  const reason = String(form.get('reason') ?? '').trim();
  let result = 'done=rejected';
  try {
    await moderateComment(staff, { commentId: String(form.get('commentId') ?? ''), decision: 'rejected', ...(reason ? { reason } : {}) });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    if (error.code === 'invalid_input') return { error: 'invalid_input' };
    result = `error=${error.code === 'forbidden' || error.code === 'conflict' ? error.code : 'not_found'}`;
  }
  resultRedirect(await queueHref(form, result));
}
