'use client';

import { type ReactNode, useActionState, useEffect, useRef } from 'react';
import { Link } from '@/i18n/navigation';
import { FormError, revealError } from '@/ui/components/FormError';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { submitKept } from '@/ui/submit-kept';
import { type EditEntryState, editEntryState } from '../actions';

// Правка записи каталога ошибок (HDA1, часть Е, находка У2): самая длинная форма модуля. Ошибка показывается у формы
// с фокусом, ввод остаётся в полях. Конфликт версий (запись изменило сканирование или другой сотрудник) говорит, что
// ничего не сохранено, и даёт ссылку открыть свежую запись в новой вкладке: свой текст можно перенести руками.

export function EntryEditForm({ children, labels }: { children: ReactNode; labels: { save: string; errors: Record<string, string>; fallback: string; reload: string; reloadHref: string } }) {
  const [state, action] = useActionState(editEntryState, { error: null } satisfies EditEntryState);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) revealError(errorRef.current);
  }, [state]);
  return (
    <form action={action} onSubmit={(event) => submitKept(event, action)} className="mt-3 flex flex-col gap-3" data-testid="code-entry-edit">
      {state.error && (
        <FormError ref={errorRef} testId="code-entry-edit-error">
          {labels.errors[state.error] ?? labels.fallback}
          {state.error === 'conflict' && (
            <>
              {' '}
              <Link href={labels.reloadHref} target="_blank" rel="noopener noreferrer" className="text-link underline">
                {labels.reload}
              </Link>
            </>
          )}
        </FormError>
      )}
      {children}
      <SubmitButton className="self-start">{labels.save}</SubmitButton>
    </form>
  );
}
