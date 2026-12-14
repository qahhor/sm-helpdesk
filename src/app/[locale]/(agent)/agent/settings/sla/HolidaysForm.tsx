'use client';

import { useActionState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { type HolidaysFormState, saveHolidaysAction } from './actions';

// Праздники и особые дни одного года вставкой списка (FR-SLA-12; решение 0316). Ошибочная строка не стирает
// вставленный список: действие возвращает текст, поле отмечено ошибкой и ссылается на неё (план HDR1, Б).

export function HolidaysForm({
  year,
  defaultText,
  labels,
  reauthHref,
}: {
  year: number;
  defaultText: string;
  labels: { field: string; hint: string; submit: string; reauth: string };
  reauthHref: string;
}) {
  const [state, action] = useActionState<HolidaysFormState, FormData>(saveHolidaysAction, {});
  const id = `holidays-${year}`;
  return (
    <form key={state.text ?? ''} action={action} className="flex flex-col gap-2">
      <input type="hidden" name="year" value={year} />
      {state.error && (
        <Alert tone="danger">
          <span id={`${id}-error`}>{state.error}</span>
          {state.reauth && (
            <>
              {' '}
              <a href={reauthHref} className="font-semibold underline">
                {labels.reauth}
              </a>
            </>
          )}
        </Alert>
      )}
      <Label htmlFor={id}>{labels.field}</Label>
      <Textarea
        id={id}
        name="dates"
        data-year={year}
        rows={5}
        defaultValue={state.text ?? defaultText}
        aria-invalid={state.error ? true : undefined}
        aria-describedby={state.error ? `${id}-error ${id}-hint` : `${id}-hint`}
      />
      <p id={`${id}-hint`} className="text-sm text-secondary-foreground">
        {labels.hint}
      </p>
      <SubmitButton variant="secondary" className="self-start">
        {labels.submit}
      </SubmitButton>
    </form>
  );
}
