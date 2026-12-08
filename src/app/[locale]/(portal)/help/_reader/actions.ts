'use server';

import { getClientDates } from '@/i18n/dates';
import { addComment, articleComments } from '@/modules/hdk/api/comments';
import { isHdkError } from '@/modules/hdk/api/errors';
import { recordClientFeedback } from '@/modules/hdk/api/feedback';
import { requireClientActor } from '@/modules/hdu/api';
import type { AddCommentResult } from '@/ui/reader/Comments';
import type { FeedbackInput, FeedbackResult } from '@/ui/reader/FeedbackForm';
import { commentItem } from './items';

// Действия читателя в кабинете (веха K3, поток В; KB-03, KB-62, KB-04, KB-60; решение 0232): оценка статьи и
// комментарий. Сессию проверяет requireClientActor, данные (Zod), права и пределы частоты проверяет модуль hdk; автор
// и организация берутся из актора, а не из запроса.

export async function articleFeedbackAction(input: FeedbackInput): Promise<FeedbackResult> {
  const client = await requireClientActor();
  try {
    const { counted } = await recordClientFeedback(client, input);
    return { ok: true, counted };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code === 'rate_limited' ? 'limited' : 'failed' };
  }
}

export async function addCommentAction(input: { number: number; locale: string; body: string }): Promise<AddCommentResult> {
  const client = await requireClientActor();
  try {
    const { commentId } = await addComment(client, input);
    // Свой комментарий читается обратно тем же путём, что и список: страница показывает то, что записано.
    const mine = (await articleComments(client, { number: input.number, locale: input.locale })).find((comment) => comment.commentId === commentId);
    if (!mine) return { ok: false, code: 'failed' };
    return { ok: true, item: commentItem(mine, await getClientDates()) };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code === 'rate_limited' ? 'limited' : error.code === 'not_found' ? 'not_found' : error.code === 'invalid_input' ? 'invalid' : 'failed' };
  }
}
