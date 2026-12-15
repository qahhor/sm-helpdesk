'use client';

import { useActionState, useEffect, useRef } from 'react';
import { submitKept } from '@/ui/submit-kept';
import { Button } from '@/ui/components/button';
import { FormError, revealError } from '@/ui/components/FormError';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { addCommentState, type CommentFormState, editCommentState } from '../actions';

// Форма комментария к идее и правки своего комментария (FR-IDEA-07; HDI1, часть В): ошибка показывается у формы, а
// набранный текст остаётся в поле (UX-C-10), как у формы новой идеи. Успех уходит переходом на страницу идеи с отметкой
// результата. Без скриптов форма отправляется браузером и после ошибки возвращает текст в поле из ответа действия.

export type CommentFormLabels = { label: string; hint?: string; submit: string; errors: Record<string, string> };

type Props = {
  number: number;
  /** Правка своего комментария: его идентификатор и текст. Без него форма добавляет новый комментарий. */
  commentId?: string;
  initialBody?: string;
  fieldId: string;
  max: number;
  variant?: 'primary' | 'secondary';
  size?: 'default' | 'small';
  labels: CommentFormLabels;
};

export function IdeaCommentForm({ number, commentId, initialBody = '', fieldId, max, variant = 'primary', size = 'default', labels }: Props) {
  const [state, action, pending] = useActionState(commentId ? editCommentState : addCommentState, { error: null, body: initialBody } satisfies CommentFormState);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) revealError(errorRef.current);
  }, [state]);
  const hintId = labels.hint ? `${fieldId}-hint` : undefined;
  return (
    <form action={action} onSubmit={(event) => submitKept(event, action)} className="flex flex-col gap-2" data-testid={commentId ? 'comment-edit-form' : 'comment-form'}>
      <input type="hidden" name="number" value={number} />
      {commentId && <input type="hidden" name="commentId" value={commentId} />}
      {state.error && (
        <FormError ref={errorRef} testId="comment-form-error">
          {labels.errors[state.error] ?? labels.errors.forbidden}
        </FormError>
      )}
      <Label htmlFor={fieldId}>{labels.label}</Label>
      <Textarea id={fieldId} name="body" required rows={3} maxLength={max} defaultValue={state.body} aria-describedby={hintId} />
      {labels.hint && (
        <p id={hintId} className="text-sm text-secondary-foreground">
          {labels.hint}
        </p>
      )}
      <Button type="submit" variant={variant} size={size} disabled={pending} className="self-start">
        {labels.submit}
      </Button>
    </form>
  );
}
