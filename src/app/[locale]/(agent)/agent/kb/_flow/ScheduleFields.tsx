'use client';

import { useState } from 'react';
import { Input } from '@/ui/components/input';
import { Checkbox } from '@/ui/components/checkbox';
import { ChoiceGroup } from '@/ui/components/choice-group';

// Когда опубликовать утверждённую версию (веха K2, поток В; проверка K1-K2, F1). Выбор и дата согласованы: ввод даты
// сам выбирает "По дате", выбор "Сразу" очищает дату. Человек не видит на экране дату, которая не уйдёт. Точка входа
// всё равно отправляет оба поля как есть, а модуль hdk отклоняет "Сразу" с датой и "По дате" без даты.

export type ScheduleLabels = { when: string; now: string; schedule: string; at: string; atHint: string };

export function ScheduleFields({ labels, publicChoice }: { labels: ScheduleLabels; publicChoice?: { label: string; scheduleHint: string } }) {
  const [mode, setMode] = useState<'now' | 'schedule'>('now');
  const [at, setAt] = useState('');
  return (
    <div className="flex flex-col gap-2">
      <ChoiceGroup
        name="mode"
        legend={labels.when}
        look="segmented"
        layout="split"
        className="max-w-xs"
        value={mode}
        onChange={(value) => {
          setMode(value === 'schedule' ? 'schedule' : 'now');
          if (value !== 'schedule') setAt('');
        }}
        options={[{ value: 'now', label: labels.now }, { value: 'schedule', label: labels.schedule }]}
      />
      <label className="flex flex-col gap-1 text-sm" htmlFor="flow-publish-at">
        {labels.at}
        <Input
          id="flow-publish-at"
          name="scheduledAt"
          type="datetime-local"
          value={at}
          required={mode === 'schedule'}
          onChange={(event) => {
            setAt(event.target.value);
            if (event.target.value) setMode('schedule');
          }}
          className="max-w-xs"
          aria-describedby="flow-publish-at-hint"
        />
      </label>
      <p id="flow-publish-at-hint" className="text-sm text-secondary-foreground">
        {labels.atHint}
      </p>
      {publicChoice && (mode === 'now' ? (
        <label className="flex min-h-control items-center gap-2 text-sm">
          <Checkbox name="makePublic" />
          {publicChoice.label}
        </label>
      ) : (
        <p role="status" className="text-sm text-secondary-foreground">{publicChoice.scheduleHint}</p>
      ))}
    </div>
  );
}
