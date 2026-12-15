'use client';

import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { Button } from './button';
import { SubmitButton } from './SubmitButton';

// Необратимое действие внутри формы (HDK1 У5, решение 0513): первое нажатие только спрашивает вопросом в строке, второе
// отправляет форму. Образец "Отклонить версию" (RejectForm): фокус переходит на вопрос, "Отмена" возвращает его к
// кнопке. name и value уходят с отправкой, как у обычной кнопки формы. Права и состояние проверяет сервер.

type Look = Pick<ComponentProps<typeof Button>, 'variant' | 'size' | 'className'>;

export function ConfirmSubmit({
  label,
  ariaLabel,
  question,
  confirm,
  cancel,
  name,
  value,
  variant = 'secondary',
  size,
  className,
}: { label: string; ariaLabel?: string; question: string; confirm: string; cancel: string; name?: string; value?: string } & Look) {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const text = useRef<HTMLParagraphElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (asking) text.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      button.current?.focus();
    }
  }, [asking]);
  if (!asking)
    return (
      <Button ref={button} type="button" variant={variant} size={size} className={className} aria-label={ariaLabel} onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  return (
    <div className="flex flex-col gap-2" data-testid="confirm-submit">
      <p ref={text} tabIndex={-1} className="font-semibold outline-none">
        {question}
      </p>
      <div className="flex flex-wrap gap-2">
        <SubmitButton variant="danger" size={size} name={name} value={value} formNoValidate>
          {confirm}
        </SubmitButton>
        <Button
          type="button"
          variant="secondary"
          size={size}
          onClick={() => {
            returnFocus.current = true;
            setAsking(false);
          }}
        >
          {cancel}
        </Button>
      </div>
    </div>
  );
}
