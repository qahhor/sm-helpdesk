'use client';

import { type ComponentProps, type MouseEvent, useEffect, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from './button';

/**
 * Кнопка отправки формы с серверным действием: на время запроса заблокирована (aria-busy), второе нажатие до
 * блокировки на сервер не уходит. Двойной щелчок не создаёт два раздела и не сдвигает раздел дважды (проверка K0, F3).
 * Нажатие по форме с незаполненным обязательным полем отправкой не считается: браузер покажет подсказку.
 */
export function SubmitButton({ onClick, disabled, 'aria-busy': busy, ...props }: Omit<ComponentProps<typeof Button>, 'type'>) {
  const { pending } = useFormStatus();
  // Нажатие принято, а React ещё не показал отправку: второе нажатие в этом промежутке отменяется. Дальше кнопку
  // держит disabled на время запроса. Запасной срок снимает отметку, если отправка так и не началась.
  const sent = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (pending) sent.current = false;
  }, [pending]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const click = (event: MouseEvent<HTMLButtonElement>) => {
    if (sent.current || pending) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
    if (event.defaultPrevented) return;
    const button = event.currentTarget;
    const form = button.form;
    if (!form || form.noValidate || button.formNoValidate || form.checkValidity()) {
      sent.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        sent.current = false;
      }, 1000);
    }
  };
  return <Button type="submit" disabled={disabled || pending} aria-busy={pending || busy} onClick={click} {...props} />;
}
