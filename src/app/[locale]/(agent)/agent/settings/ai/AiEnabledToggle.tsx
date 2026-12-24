'use client';

import { useState } from 'react';
import { Checkbox } from '@/ui/components/checkbox';

// Выключатель помощника целиком (HDA1, часть Е, находка У3). Снятый флажок, когда помощник был включён, требует
// второго флажка "Да, выключить": первая линия всех организаций переходит к сотрудникам, это заметнее остальных полей
// вкладки. Флажок подтверждения обязательный, форма без него не отправится. Без скриптов второго флажка нет, сервер
// сохраняет как раньше.
// HDA2, Д10 (решение 0568): предупреждение появляется областью role="alert" и описывает флажок (aria-describedby),
// программа экранного доступа читает его сразу после снятия флажка.

export function AiEnabledToggle({ initial, labels }: { initial: boolean; labels: { enabled: string; confirm: string; warning: string } }) {
  const [checked, setChecked] = useState(initial);
  const disabling = initial && !checked;
  return (
    <>
      <label className="inline-flex min-h-control cursor-pointer items-center gap-3 font-semibold">
        <Checkbox name="enabled" checked={checked} onChange={(e) => setChecked(e.target.checked)} aria-describedby={disabling ? 'ai-enabled-hint ai-disable-warning' : 'ai-enabled-hint'} />
        {labels.enabled}
      </label>
      {disabling && (
        <div className="flex flex-col gap-1 rounded-control border border-destructive bg-destructive-bg p-3 text-destructive-on-bg" data-testid="ai-disable-confirm">
          <p id="ai-disable-warning" role="alert" className="text-sm">
            {labels.warning}
          </p>
          <label className="inline-flex min-h-control items-center gap-3">
            <Checkbox name="confirmDisable" required />
            {labels.confirm}
          </label>
        </div>
      )}
    </>
  );
}
