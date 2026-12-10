'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';

// "Отправить снова" с подтверждением: отправка письма необратима, окно называет число выбранных писем. Флажки стоят в
// таблице и ссылаются на форму атрибутом form, сама форма в окне. Окно общее (ConfirmDialog; аудит удобства 06.12.2026,
// Р-11, план UX8, решение 8): кнопка подтверждения заблокирована на время запроса, второе нажатие на сервер не уходит
// (раньше двойное нажатие показывало "Снова в очереди: 0"), после ответа окно закрывается.

export const RETRY_FORM = 'mail-queue-retry';

export type RetryLabels = {
  intro: string;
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

export function RetryForm({ action, labels }: { action: (form: FormData) => Promise<void>; labels: RetryLabels }) {
  // null: окно ещё не открывалось (без скриптов число не посчитать, подтверждение остаётся).
  const [count, setCount] = useState<number | null>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-secondary-foreground">{labels.intro}</p>
      <ConfirmDialog
        action={action}
        fields={{}}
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
