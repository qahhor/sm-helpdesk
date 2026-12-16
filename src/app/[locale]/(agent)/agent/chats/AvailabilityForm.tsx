'use client';

import { useState, useSyncExternalStore, useTransition } from 'react';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { setAvailabilityAction } from './actions';

// "Моё состояние" в разделе "Чаты" (HDT2, И19): выбор сохраняется сразу, рядом "Сохраняется" и "Сохранено". Без
// скриптов обычная форма с кнопкой "Сохранить": кнопка видна, пока страница не ожила.

const noSubscribe = () => () => undefined;

export type AvailabilityLabels = { label: string; apply: string; saving: string; saved: string; options: { value: string; label: string }[] };

export function AvailabilityForm({ value, labels }: { value: string; labels: AvailabilityLabels }) {
  const enhanced = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);
  const save = (status: string) => {
    setSaved(false);
    const form = new FormData();
    form.set('status', status);
    startTransition(async () => {
      await setAvailabilityAction(form);
      setSaved(true);
    });
  };
  return (
    <form action={setAvailabilityAction} className="flex items-center gap-2">
      <label htmlFor="chat-status" className="text-sm text-secondary-foreground">
        {labels.label}
      </label>
      <Select id="chat-status" name="status" defaultValue={value} onChange={enhanced ? (event) => save(event.target.value) : undefined}>
        {labels.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {!enhanced && (
        <SubmitButton variant="secondary" size="small">
          {labels.apply}
        </SubmitButton>
      )}
      <span role="status" className="text-sm text-secondary-foreground" data-availability-state="">
        {pending ? labels.saving : saved ? labels.saved : ''}
      </span>
    </form>
  );
}
