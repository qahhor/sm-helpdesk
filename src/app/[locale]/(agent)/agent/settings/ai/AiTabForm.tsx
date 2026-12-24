'use client';

import { Fragment, type ReactNode, useActionState, useEffect, useRef, useState } from 'react';
import { FormError, revealError } from '@/ui/components/FormError';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { submitKept } from '@/ui/submit-kept';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { matchesSetting } from './presentation';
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
  goToField: string;
  filter?: { label: string; clear: string; empty: string; count: string };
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
  const [reset, setReset] = useState(0);
  const [dismissed, setDismissed] = useState<AiFormState | null>(null);
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const filter = labels.filter;

  // Отбор вне формы. Скрываем строки без размонтирования, чтобы не терять правки при поиске.
  useEffect(() => {
    const form = formRef.current;
    if (!filter || !form) return;
    let found = 0;
    for (const row of form.querySelectorAll<HTMLElement>('[data-setting]')) {
      const fields = Array.from(row.querySelectorAll('textarea,select'), field =>
        field instanceof HTMLSelectElement ? field.selectedOptions[0]?.text ?? '' : (field as HTMLTextAreaElement).value);
      row.hidden = !matchesSetting(query, [row.dataset.setting ?? '', ...fields]);
      if (!row.hidden) found++;
    }
    setCount(found);
  }, [query, reset, filter]);

  // Ошибка: поле с отметкой aria-invalid, его название в сообщении, фокус на сообщение. Правка снова не сохранена.
  useEffect(() => {
    const form = formRef.current;
    if (!form || !state.error) return;
    form.querySelectorAll('[aria-invalid="true"]').forEach((node) => node.removeAttribute('aria-invalid'));
    const found = state.field ? fieldName(form, state.field) : { label: '', element: null };
    found.element?.setAttribute('aria-invalid', 'true');
    setNamed(found.label);
    setQuery('');
    // Общая полоса очищается при отправке. При отказе сервера изменения по-прежнему можно отменить.
    form.dispatchEvent(new Event('change'));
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

  const message = !state.error || dismissed === state
    ? null
    : state.error === 'invalid_input' && named
      ? (state.field && /\.(ru|uz|en)$/.test(state.field) ? labels.invalidTopic : labels.invalidField).replace('{field}', named)
      : (labels.errors[state.error] ?? labels.errors.invalid_input);

  return (
    <>
    {filter && (
      <div role="search" aria-label={filter.label} className="flex min-w-0 flex-wrap items-center gap-2">
        <Input ref={search} data-ai-filter="" type="search" value={query} onChange={event => setQuery(event.target.value)}
          aria-label={filter.label} placeholder={filter.label} className="min-w-0 flex-1 basis-64" />
        {query && <>
          <Button type="button" variant="secondary" onClick={() => { setQuery(''); search.current?.focus(); }}>{filter.clear}</Button>
          <span role="status" className="text-sm text-secondary-foreground">{count ? filter.count + ' ' + count : filter.empty}</span>
        </>}
      </div>
    )}
    <form
      ref={formRef}
      aria-busy={pending}
      action={run}
      onSubmit={(event) => {
        if (pending) { event.preventDefault(); return; }
        setDirty(false);
        submitKept(event, run);
      }}
      onChange={() => setDirty(true)}
      onReset={() => {
        setDirty(false);
        setDismissed(state);
        setQuery('');
        setReset(value => value + 1);
      }}
      className="flex min-w-0 flex-col gap-3 [&_input]:scroll-mb-40 [&_textarea]:scroll-mb-40 [&_select]:scroll-mb-40"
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
      {message && state.field && named && (
        <button type="button" className="min-h-control self-start font-semibold text-link underline"
          onClick={() => {
            setQuery('');
            const form = formRef.current;
            if (form && state.field) {
              const target = fieldName(form, state.field).element;
              requestAnimationFrame(() => revealError(target));
            }
          }}>{labels.goToField}</button>
      )}
      <div inert={pending} className="flex min-w-0 flex-col gap-3">
        <Fragment key={reset}>{children}</Fragment>
      </div>
      <div inert={pending} className="contents">{footer}</div>
    </form>
    </>
  );
}
