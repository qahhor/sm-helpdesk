'use server';

import { isHdkError } from '@/modules/hdk/api/errors';
import { type ReplyArticle, searchReplyArticles } from '@/modules/hdk/api/reply-articles';
import { requireStaffActor } from '@/modules/hdu/api';

// Поиск статьи или решения для вставки в ответ по "?" (план GAP1, пункт CR-4; решение 0520). Сессию проверяет
// requireStaffActor, вход и выдачу модуль hdk: только статьи, которые откроет клиент. Ошибка входа даёт пустой список:
// окно вставки просто ничего не показывает, поле ответа работает дальше.
export async function searchReplyArticlesAction(q: string, locale: string): Promise<ReplyArticle[]> {
  const staff = await requireStaffActor();
  try {
    return await searchReplyArticles(staff, { q, locale });
  } catch (error) {
    if (isHdkError(error)) return [];
    throw error;
  }
}
