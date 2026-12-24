'use client';

import { useRouter } from 'next/navigation';

import { useState, useTransition, type ReactNode } from 'react';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { saveCare } from './actions';

// Не сбрасываем форму при конфликте. При обновлении серверного дерева поля ввода остаются в DOM.
export function CareForm({
  kind,
  children,
  label,
  errors,
  list,
  primary = false,
}: {
  kind: string;
  children: ReactNode;
  label: string;
  list?: string;
  primary?: boolean;
  errors: Record<string, string>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <form
      data-kind={kind}
      data-open={kind === 'open' ? true : undefined}
      className="flex min-w-0 flex-col items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setError(undefined);
        start(async () => {
          const result = await saveCare(data);
          setError(result);
          if (result === 'changed') router.refresh();
        });
      }}
    >
      <input type="hidden" name="kind" value={kind} />
      {list && <input type="hidden" name="list" value={list} />}
      {children}
      {error && <Alert tone="danger">{errors[error]}</Alert>}
      <SubmitButton
        className="max-w-full whitespace-normal"
        disabled={pending}
        aria-busy={pending}
        variant={primary ? 'primary' : 'secondary'}
      >
        {label}
      </SubmitButton>
    </form>
  );
}
