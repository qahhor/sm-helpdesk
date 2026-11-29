'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/components/button';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { rejectVersionAction } from '../review/actions';

// "Отклонить версию" со вторым шагом (проверка K1-K2, F12): отказ необратим (версия уходит в rejected, язык
// освобождается), поэтому первое нажатие только спрашивает "Отклонить версию N?", как удаление заметки и откат.
// "Отмена" возвращает фокус на кнопку. Права и состояние всё равно проверяют api/approval.ts и база.

export type RejectLabels = { submit: string; hint: string; question: string; confirm: string; cancel: string };

export function RejectForm({ refs, labels }: { refs: { number: number; locale: string; versionId: string; back?: string }; labels: RejectLabels }) {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (asking) question.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      button.current?.focus();
    }
  }, [asking]);
  return (
    <form action={rejectVersionAction} className="flex flex-col gap-1">
      <input type="hidden" name="number" value={refs.number} />
      <input type="hidden" name="locale" value={refs.locale} />
      <input type="hidden" name="versionId" value={refs.versionId} />
      {refs.back && <input type="hidden" name="back" value={refs.back} />}
      {asking ? (
        <div className="flex flex-col gap-2" data-testid="reject-confirm">
          <p ref={question} tabIndex={-1} className="font-semibold">
            {labels.question}
          </p>
          <div className="flex flex-wrap gap-2">
            <SubmitButton variant="danger">{labels.confirm}</SubmitButton>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                returnFocus.current = true;
                setAsking(false);
              }}
            >
              {labels.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <Button ref={button} type="button" variant="danger" className="self-start" onClick={() => setAsking(true)}>
          {labels.submit}
        </Button>
      )}
      <p className="max-w-prose text-sm text-secondary-foreground">{labels.hint}</p>
    </form>
  );
}
