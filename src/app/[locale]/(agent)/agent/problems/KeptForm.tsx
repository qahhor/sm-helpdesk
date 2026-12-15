'use client';

import { type ReactNode, useActionState, useEffect, useRef } from 'react';
import { FormError, revealError } from '@/ui/components/FormError';
import { submitKept } from '@/ui/submit-kept';
import type { KeptState } from './kept-state';

// Форма модуля hdp без потери ввода (план HDP1, часть Б, У1): действие возвращает состояние с ошибкой и найденными
// кусками текста, поля остаются заполненными. Успех ведёт переходом с отметкой, как раньше. Без скриптов форму
// отправляет браузер, и ошибка приходит обычным ответом действия.

const INITIAL: KeptState = { error: null, findings: [], reauth: false };

export type KeptLabels = { findings: string; reauth: string; reauthHref: string };

export function KeptForm({
  action,
  labels,
  className,
  testId,
  lang,
  children,
  ...rest
}: {
  action: (state: KeptState, form: FormData) => Promise<KeptState>;
  labels: KeptLabels;
  className?: string;
  testId?: string;
  lang?: string;
  children: ReactNode;
} & Record<`data-${string}`, string>) {
  const [state, run] = useActionState(action, INITIAL);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) revealError(errorRef.current);
  }, [state]);
  return (
    <form action={run} onSubmit={(event) => submitKept(event, run)} className={className} data-testid={testId} lang={lang} {...rest}>
      {state.error && (
        <FormError ref={errorRef} testId={testId ? `${testId}-error` : undefined}>
          {state.error}
          {state.reauth && (
            <>
              {' '}
              <a href={labels.reauthHref} className="font-semibold underline">
                {labels.reauth}
              </a>
            </>
          )}
          {state.findings.length > 0 && (
            <>
              <span className="mt-2 block font-semibold">{labels.findings}</span>
              <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
                {state.findings.map((finding, index) => (
                  <li key={index} className="break-words">
                    {finding.label ? `${finding.label}: ` : ''}
                    <mark className="rounded-control bg-warning-bg px-1 text-foreground">{finding.text}</mark>
                  </li>
                ))}
              </ul>
            </>
          )}
        </FormError>
      )}
      {state.note && !state.error && <p className="text-sm text-secondary-foreground" role="status">{state.note}</p>}
      {children}
    </form>
  );
}
