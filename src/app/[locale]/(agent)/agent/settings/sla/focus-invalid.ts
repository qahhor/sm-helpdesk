import { type RefObject, useEffect } from 'react';

/** После отказа сервера фокус на первом поле с ошибкой: форма открылась заново и прежний фокус потеряла. */
export function useFocusInvalid(form: RefObject<HTMLFormElement | null>, answer: unknown): void {
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [form, answer]);
}
