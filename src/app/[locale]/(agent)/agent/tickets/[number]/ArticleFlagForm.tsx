'use client';

import { useActionState, useId } from 'react';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { type ArticleFlagError, type ArticleFlagState, flagArticleAction } from './knowledge-actions';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';

// "Статью нужно исправить" у статьи в блоке связанных статей обращения (веха K4, поток Г, задача 12; KB-23). Форма
// раскрывается по кнопке: комментарий до 1000 знаков уходит заметкой для сотрудников к статье, владелец получает
// задачу проверить статью. Итог показывается в блоке; клиент комментария не видит.

export type ArticleFlagLabels = { open: string; label: string; hint: string; submit: string; done: string; doneNoMark: string; errors: Record<ArticleFlagError, string> };

const START: ArticleFlagState = { status: 'idle' };
const COMMENT_MAX = 1000;

export function ArticleFlagForm({ number, ticketId, labels }: { number: number; ticketId: string; labels: ArticleFlagLabels }) {
  const [state, action, pending] = useActionState(flagArticleAction, START);
  const id = useId();
  if (state.status === 'done')
    return (
      <div className="w-full" data-article-flagged={number}>
        <Alert tone="success">{state.marked ? labels.done : labels.doneNoMark}</Alert>
      </div>
    );
  return (
    <details className="w-full" data-article-flag={number}>
      <DisclosureSummary className="text-sm text-link underline-offset-2 hover:underline">{labels.open}</DisclosureSummary>
      <form action={action} className="mt-2 flex flex-col gap-1">
        <input type="hidden" name="number" value={number} />
        <input type="hidden" name="ticketId" value={ticketId} />
        {state.status === 'error' && <Alert tone="danger">{labels.errors[state.code]}</Alert>}
        <label htmlFor={`${id}-comment`} className="text-xs font-medium text-secondary-foreground">
          {labels.label}
        </label>
        <Textarea id={`${id}-comment`} name="comment" required maxLength={COMMENT_MAX} aria-describedby={`${id}-hint`} />
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {labels.hint}
        </p>
        <SubmitButton variant="secondary" size="small" className="self-start" disabled={pending}>
          {labels.submit}
        </SubmitButton>
      </form>
    </details>
  );
}
