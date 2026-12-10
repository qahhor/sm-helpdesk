'use client';

import { useState, useSyncExternalStore } from 'react';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';

// "Отложить" одним списком вариантов вместо четырёх кнопок (UX-A-11; план U1, решение 5; решение 0300): на час, до
// завтра, до понедельника или до своей даты; поле даты появляется, когда выбрана своя дата. Отправка обычной формой
// (snoozeAction): быстрые варианты считаются на сервере в часовом поясе поддержки. Без скриптов поле даты видно
// всегда. "Вернуть в очередь" отдельной кнопкой, только у отложенного обращения.

const noSubscribe = () => () => {};
const PRESETS = ['hour', 'tomorrow', 'monday', 'custom'] as const;

export type SnoozeLabels = { field: string; presets: Record<(typeof PRESETS)[number], string>; until: string; submit: string; clear: string };

export function SnoozeControl({
  number,
  seen,
  snoozed,
  action,
  labels,
}: {
  number: number;
  seen: string;
  snoozed: boolean;
  action: (form: FormData) => void | Promise<void>;
  labels: SnoozeLabels;
}) {
  const enhanced = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [preset, setPreset] = useState<(typeof PRESETS)[number]>('hour');
  const custom = !enhanced || preset === 'custom';
  return (
    <div className="flex flex-col gap-2" data-snooze="">
      <form action={action} className="flex flex-col gap-2">
        <input type="hidden" name="number" value={number} />
        <input type="hidden" name="seen" value={seen} />
        <label htmlFor="ctl-snooze" className="text-xs font-medium text-secondary-foreground">
          {labels.field}
        </label>
        <Select id="ctl-snooze" name="preset" value={preset} onChange={(event) => setPreset(event.target.value as (typeof PRESETS)[number])} data-snooze-first="">
          {PRESETS.map((value) => (
            <option key={value} value={value}>
              {labels.presets[value]}
            </option>
          ))}
        </Select>
        {custom && <Input type="datetime-local" name="until" aria-label={labels.until} required={enhanced} />}
        <SubmitButton variant="secondary" className="self-start">
          {labels.submit}
        </SubmitButton>
      </form>
      {snoozed && (
        <form action={action}>
          <input type="hidden" name="number" value={number} />
          <input type="hidden" name="seen" value={seen} />
          <input type="hidden" name="preset" value="clear" />
          <SubmitButton variant="ghost" size="small">
            {labels.clear}
          </SubmitButton>
        </form>
      )}
    </div>
  );
}
