'use server';

import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale } from 'next-intl/server';
import { moderateComment } from '@/modules/hdk/api/comments';
import { isHdkError } from '@/modules/hdk/api/errors';
import { requireStaffActor } from '@/modules/hdu/api';

// Решение модератора по комментарию клиента (веха K3, задача В2; KB-60; решение 0232). Сессию проверяет
// requireStaffActor; данные (Zod), уровень 3 в пространстве статьи и журнал в той же транзакции проверяет и пишет
// модуль hdk (api/comments.ts). Действие возвращает на очередь с итогом кодом.

export async function moderateCommentAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const decision = String(form.get('decision') ?? '');
  const reason = String(form.get('reason') ?? '').trim();
  let result = `done=${decision === 'published' ? 'published' : 'rejected'}`;
  try {
    await moderateComment(staff, { commentId: String(form.get('commentId') ?? ''), decision, ...(decision === 'rejected' && reason ? { reason } : {}) });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code === 'forbidden' || error.code === 'not_found' || error.code === 'conflict' ? error.code : 'invalid_input'}`;
  }
  resultRedirect(`/${page}/agent/kb/comments?${result}`);
}
