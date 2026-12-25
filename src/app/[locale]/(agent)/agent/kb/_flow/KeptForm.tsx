'use client';

import { type ComponentProps, useActionState, useEffect, useRef } from 'react';
import { FormError, revealError } from '@/ui/components/FormError';
import { submitKept } from '@/ui/submit-kept';

// Форма базы знаний, которая не теряет набранное при отказе (план HDK3, Ж3; HDK2 У16): действие при отказе возвращает
// код причины вместо перехода, поля остаются как были (submitKept). Причина стоит над полями и получает фокус. Успех и
// отказы, после которых форма не нужна, действие ведёт переходом.

export type Refusal = { error: string } | null;

export function KeptForm({ action, errors, children, ...props }: Omit<ComponentProps<'form'>, 'action' | 'onSubmit'> & {
  action: (last: Refusal, form: FormData) => Promise<Refusal>;
  /** Тексты причин отказа по кодам. */
  errors: Record<string, string>;
}) {
  const [state, run] = useActionState(action, null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state) revealError(notice.current);
  }, [state]);
  return (
    <form {...props} action={run} onSubmit={(event) => submitKept(event, run)}>
      {state && <FormError ref={notice}>{errors[state.error] ?? state.error}</FormError>}
      {children}
    </form>
  );
}
