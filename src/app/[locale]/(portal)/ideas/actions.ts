'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { followIdea } from '@/modules/hdi/api/board';
import { addComment, editComment } from '@/modules/hdi/api/comments';
import { parseIdeaNumber } from '@/modules/hdi/api/constants';
import { isHdiError } from '@/modules/hdi/api/errors';
import { editOwnIdea, setIdeaShowOrg } from '@/modules/hdi/api/submit';
import { unvoteIdea, voteIdea } from '@/modules/hdi/api/votes';
import { requireClientActor } from '@/modules/hdu/api';

// Голос за идею без ухода со страницы (FR-IDEA-02, 04; план M7, задачи 3 и 5). Голосующий из актора клиента, номер идеи
// только поиск строки. Ошибка возвращается кодом: страница откатывает мгновенный отклик и показывает текст.
// Подписка и показ организации: обычные формы с переходом обратно на страницу идеи и отметкой результата в адресе.
// Комментарии и правка своей идеи возвращают ошибку и введённое в форму (HDI1, часть В): текст не теряется, успех
// уходит тем же переходом. Все формы работают и без скриптов.

export type VoteResult = { voted: boolean; voteCount: number; score: number } | { error: string };

export async function voteAction(input: { number: number; vote: boolean }): Promise<VoteResult> {
  const client = await requireClientActor();
  try {
    return input.vote ? await voteIdea(client, { number: input.number }) : await unvoteIdea(client, { number: input.number });
  } catch (error) {
    if (!isHdiError(error)) throw error;
    return { error: error.code };
  }
}

async function ideaForm(formData: FormData, run: (number: number) => Promise<unknown>, done: string, hash = ''): Promise<never> {
  const locale = await getLocale();
  const number = parseIdeaNumber(String(formData.get('number') ?? ''));
  if (!number) redirect(`/${locale}/ideas`);
  let status = done;
  try {
    const result = await run(number);
    if (typeof result === 'string') status = result;
  } catch (error) {
    if (!isHdiError(error)) throw error;
    status = `error-${error.code}`;
  }
  redirect(`/${locale}/ideas/${number}?status=${status}${hash}`);
}

/** "Следить" и "Не следить" (FR-IDEA-11). */
export async function followAction(formData: FormData): Promise<void> {
  const client = await requireClientActor();
  const follow = formData.get('follow') === '1';
  await ideaForm(formData, (number) => followIdea(client, { number, follow }), follow ? 'followed' : 'unfollowed');
}

/** "Показывать мою организацию" у своей идеи в любой момент (FR-IDEA-06, решение 7). */
export async function showOrgAction(formData: FormData): Promise<void> {
  const client = await requireClientActor();
  await ideaForm(formData, (number) => setIdeaShowOrg(client, { number, showOrg: formData.get('showOrg') === 'on' }), 'saved');
}

export type EditIdeaState = { error: string | null; findings: string[] | null; values: { title: string; body: string; moduleId: string; showOrg: boolean } | null };

/**
 * Правка своей идеи, пока она на модерации (решение 5). Находки проверки текста предупреждают, как при подаче
 * (решение 9; HDI1, К5): правка сохраняется после повторной отправки с отметкой confirm.
 */
export async function editIdeaState(_state: EditIdeaState, formData: FormData): Promise<EditIdeaState> {
  const client = await requireClientActor();
  const locale = await getLocale();
  const number = parseIdeaNumber(String(formData.get('number') ?? ''));
  if (!number) redirect(`/${locale}/ideas`);
  const values = {
    title: String(formData.get('title') ?? ''),
    body: String(formData.get('body') ?? ''),
    moduleId: String(formData.get('moduleId') ?? ''),
    showOrg: formData.get('showOrg') === 'on',
  };
  try {
    const result = await editOwnIdea(client, { number, ...values, confirmFindings: formData.get('confirm') === '1' });
    if (result.status === 'confirm') return { error: null, findings: result.findings, values };
  } catch (error) {
    if (!isHdiError(error)) throw error;
    return { error: error.code, findings: null, values };
  }
  redirect(`/${locale}/ideas/${number}?status=edited`);
}

export type CommentFormState = { error: string | null; body: string };

async function commentForm(formData: FormData, run: (number: number, body: string) => Promise<string>, done: string): Promise<CommentFormState> {
  const locale = await getLocale();
  const number = parseIdeaNumber(String(formData.get('number') ?? ''));
  if (!number) redirect(`/${locale}/ideas`);
  const body = String(formData.get('body') ?? '');
  let status: string;
  try {
    status = (await run(number, body)) === 'pending' ? 'comment_held' : done;
  } catch (error) {
    if (!isHdiError(error)) throw error;
    return { error: error.code, body };
  }
  redirect(`/${locale}/ideas/${number}?status=${status}#idea-comments`);
}

/** Комментарий клиента (FR-IDEA-07): с находками или ссылкой уходит на проверку модератору (решение 8). */
export async function addCommentState(_state: CommentFormState, formData: FormData): Promise<CommentFormState> {
  const client = await requireClientActor();
  return commentForm(formData, async (number, body) => (await addComment(client, { number, body })).status, 'commented');
}

/** Правка своего комментария в первые 15 минут. */
export async function editCommentState(_state: CommentFormState, formData: FormData): Promise<CommentFormState> {
  const client = await requireClientActor();
  return commentForm(formData, async (_number, body) => (await editComment(client, { commentId: String(formData.get('commentId') ?? ''), body })).status, 'comment_saved');
}
