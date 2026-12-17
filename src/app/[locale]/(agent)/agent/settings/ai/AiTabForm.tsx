'use client';

import { type ReactNode, useActionState, useEffect, useRef, useState } from 'react';
import { FormError, revealError } from '@/ui/components/FormError';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { submitKept } from '@/ui/submit-kept';
import type { AiFormState } from './actions';

// Форма вкладки настроек AI без потери ввода (HDA2, У2; решение 0568). Ошибка сервера приходит состоянием: поля
// остаются заполненными, фокус встаёт на сообщение, а в нём названо поле (подпись и заголовок группы с экрана), само
// поле получает aria-invalid. Несохранённая правка: браузер предупредит при закрытии вкладки, а переход на другую
// вкладку раздела спрашивает подтверждение. Без скриптов форму отправляет браузер, ошибка приходит ответом действия.

export type AiTabFormLabels = {
  errors: Record<string, string>;
  /** Ошибка с названием поля: {field}. */
  invalidField: string;
  /** Ошибка слова обязательной темы: {field}. */
  invalidTopic: string;
  reauth: string;
  reauthHref: string;
  /** Вопрос перед переходом на другую вкладку с несохранённой правкой. */
  leave: string;
};

const INITIAL: AiFormState = { error: null, field: null };

/** Название поля с экрана: заголовок группы (тема) и подпись поля (язык). */
function fieldName(form: HTMLFormElement, field: string): { label: string; element: HTMLElement | null } {
  const element = form.elements.namedItem(field);
  const input = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement ? element : null;
  if (!input) return { label: '', element: null };
  const legend = input.closest('fieldset')?.querySelector('legend')?.textContent?.trim();
  const own = input.labels?.[0]?.textContent?.trim();
  return { label: [legend, own].filter(Boolean).join(', '), element: input };
}

export function AiTabForm({
  action,
  labels,
  testId,
  footer,
  children,
}: {
  action: (state: AiFormState, form: FormData) => Promise<AiFormState>;
  labels: AiTabFormLabels;
  testId?: string;
  footer: ReactNode;
  children: ReactNode;
}) {
  const [state, run, pending] = useActionState(action, INITIAL);
  const formRef = useRef<HTMLFormElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const [dirty, setDirty] = useState(false);
  const [named, setNamed] = useState('');

  // Ошибка: поле с отметкой aria-invalid, его название в сообщении, фокус на сообщение. Правка снова не сохранена.
  useEffect(() => {
    const form = formRef.current;
    if (!form || !state.error) return;
    form.querySelectorAll('[aria-invalid="true"]').forEach((node) => node.removeAttribute('aria-invalid'));
    const found = state.field ? fieldName(form, state.field) : { label: '', element: null };
    found.element?.setAttribute('aria-invalid', 'true');
    setNamed(found.label);
    setDirty(true);
    revealError(errorRef.current);
  }, [state]);

  useUnsavedGuard(dirty && !pending);

  // Переход по вкладкам раздела (ссылки с data-tab) при несохранённой правке спрашивает подтверждение. Слушатель на
  // документе в фазе захвата: отказ останавливает и переход ссылки, и обработку React.
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[data-tab]') : null;
      if (!link || link.getAttribute('aria-current') === 'page') return;
      if (window.confirm(labels.leave)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('click', guard, true);
    return () => document.removeEventListener('click', guard, true);
  }, [dirty, labels.leave]);

  const message = !state.error
    ? null
    : state.error === 'invalid_input' && named
      ? (state.field && /\.(ru|uz|en)$/.test(state.field) ? labels.invalidTopic : labels.invalidField).replace('{field}', named)
      : (labels.errors[state.error] ?? labels.errors.invalid_input);

  return (
    <form
      ref={formRef}
      action={run}
      onSubmit={(event) => {
        setDirty(false);
        submitKept(event, run);
      }}
      onChange={() => setDirty(true)}
      onReset={() => setDirty(false)}
      className="flex flex-col gap-4"
      {...(testId ? { 'data-testid': testId } : {})}
    >
      {message && (
        <FormError ref={errorRef} testId="ai-settings-error">
          {message}
          {state.error === 'stale_session' && (
            <>
              {' '}
              <a href={labels.reauthHref} className="font-semibold underline">
                {labels.reauth}
              </a>
            </>
          )}
        </FormError>
      )}
      {children}
      {footer}
    </form>
  );
}
