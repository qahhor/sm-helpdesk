'use client';

import { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';

// "Отправить снова" с подтверждением: отправка письма необратима, окно называет число выбранных писем. Флажки стоят в
// таблице и ссылаются на форму атрибутом form, сама форма в окне. Окно общее (ConfirmDialog; аудит удобства 06.12.2026,
// Р-11, план UX8, решение 8): кнопка подтверждения заблокирована на время запроса, второе нажатие на сервер не уходит
// (раньше двойное нажатие показывало "Снова в очереди: 0"), после ответа окно закрывается.

export const RETRY_FORM = 'mail-queue-retry';

export type RetryLabels = {
  intro: string;
  selected: string;
  open: string;
  /** Заголовок окна по числу писем: titles[n] для n писем, от 0 до предела повтора. */
  titles: string[];
  text: string;
  none: string;
  confirm: string;
  sending: string;
  cancel: string;
  close: string;
};

/** Число выбранных писем: значения отмеченных флажков без повторов (у строки флажок есть в узком и в широком виде). */
function selected(): number {
  const boxes = document.querySelectorAll<HTMLInputElement>(`input[name="ids"][form="${RETRY_FORM}"]:checked`);
  return new Set([...boxes].map((box) => box.value)).size;
}

export function RetryForm({ action, labels, fields }: { fields: Record<string, string>; action: (form: FormData) => Promise<void>; labels: RetryLabels }) {
  // null: окно ещё не открывалось (без скриптов число не посчитать, подтверждение остаётся).
  const [count, setCount] = useState<number | null>(null);
  // Обе раскладки отображают один выбор даже после поворота экрана.
  useEffect(() => {
    const sync = (event: Event) => {
      const source = event.target;
      if (!(source instanceof HTMLInputElement) || source.name !== 'ids' || source.getAttribute('form') !== RETRY_FORM) return;
      for (const input of document.querySelectorAll<HTMLInputElement>('input[name="ids"][form="mail-queue-retry"]')) {
        if (input.value === source.value) input.checked = source.checked;
      }
      setCount(selected());
    };
    document.addEventListener('change', sync);
    return () => document.removeEventListener('change', sync);
  }, []);
  return (
    <div className="tablet:sticky tablet:bottom-2 z-sticky flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-card p-3">
      <p className="min-w-0 flex-1 basis-56 text-sm text-secondary-foreground">
        {count ? <span aria-live="polite" className="font-semibold text-foreground">{labels.selected} {count}</span> : labels.intro}
      </p>
      <ConfirmDialog
        action={action}
        fields={fields}
        formId={RETRY_FORM}
        tone="primary"
        triggerVariant="secondary"
        canConfirm={count !== 0}
        onOpenChange={(open) => {
          if (open) setCount(selected());
        }}
        labels={{
          open: labels.open,
          title: count ? (labels.titles[Math.min(count, labels.titles.length - 1)] ?? labels.open) : labels.open,
          text: count === 0 ? labels.none : labels.text,
          confirm: labels.confirm,
          cancel: labels.cancel,
          close: labels.close,
        }}
      />
    </div>
  );
}
