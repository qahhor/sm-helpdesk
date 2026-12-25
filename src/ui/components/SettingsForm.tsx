'use client';

import { type ComponentProps, type ReactNode, useEffect, useRef } from 'react';
import { cn } from '@/ui/cn';
import { Alert } from './alert';
import { revealError } from './FormError';
import { SaveBar } from './SaveBar';
import type { SaveBarLabels } from './SaveBarState';
import { SubmitButton } from './SubmitButton';

// Образец "Форма настроек" (HDC2, У5; docs/design/hub-system.md): поля в карточках, одна кнопка "Сохранить" в
// закреплённой полосе, итог над полями. Ответ приходит в форму (useActionState), а не переходом по адресу: после отказа
// введённое остаётся. Фокус после отказа встаёт на первое поле с ошибкой, без ошибки у поля на общее сообщение; после
// сохранения на итог. key формы экран меняет по ответу: поля берут введённое или сохранённое. Поля: FormField и CheckField с error.

export type SettingsOutcome = { tone: 'success' | 'danger'; text: string } | null;

function Outcome({ outcome }: { outcome: NonNullable<SettingsOutcome> }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = box.current;
    revealError(outcome.tone === 'danger' ? (node?.closest('form')?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? node) : node);
    // Повтор того же ответа: экран меняет key формы, и итог появляется заново.
  }, [outcome.tone, outcome.text]);
  return (
    <div ref={box} tabIndex={-1} className="scroll-mt-header rounded-control focus-ring">
      <Alert tone={outcome.tone}>{outcome.text}</Alert>
    </div>
  );
}

export function SettingsForm({
  outcome,
  saveLabel,
  saveBar,
  className,
  children,
  ...props
}: Omit<ComponentProps<'form'>, 'children'> & {
  /** Итог последнего сохранения. Пусто: форма ещё не отправлялась. */
  outcome: SettingsOutcome;
  saveLabel: string;
  saveBar: SaveBarLabels;
  children: ReactNode;
}) {
  return (
    <form className={cn('flex min-w-0 flex-col gap-4', className)} {...props}>
      {outcome && <Outcome outcome={outcome} />}
      {children}
      <SaveBar labels={saveBar}>
        <SubmitButton>{saveLabel}</SubmitButton>
      </SaveBar>
    </form>
  );
}
