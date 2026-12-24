'use client';

import { useState, useSyncExternalStore, useTransition } from 'react';
import { cn } from '@/ui/cn';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { setAvailabilityAction, updateAvailabilityAction } from './actions';
import type { InboxData } from './load';

// "Моё состояние" в разделе "Чаты" (HDT2, И19): выбор сохраняется сразу, рядом "Сохраняется" и "Сохранено". Без
// скриптов обычная форма с кнопкой "Сохранить": кнопка видна, пока страница не ожила.

const noSubscribe = () => () => undefined;

export type AvailabilityLabels = { label: string; apply: string; saving: string; saved: string; failed: string; options: { value: string; label: string }[] };

export function AvailabilityForm({ value, labels, onSaved }: { value: string; labels: AvailabilityLabels; onSaved: (data: InboxData) => void }) {
  const enhanced = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<'saved' | 'failed' | null>(null);
  const save = (status: string) => {
    setState(null);
    startTransition(async () => {
      try {
        const data = await updateAvailabilityAction(status);
        if (data) onSaved(data);
        setState('saved');
      } catch {
        setState('failed');
      }
    });
  };
  return (
    <form action={setAvailabilityAction} className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
      <label htmlFor="chat-status" className="sr-only">
        {labels.label}
      </label>
      <div className="relative min-w-0 flex-1">
        <span aria-hidden className={cn('pointer-events-none absolute start-3 top-1/2 size-2 -translate-y-1/2 rounded-chip', value === 'online' ? 'bg-label-green-fg' : value === 'away' ? 'bg-label-orange-fg' : 'bg-muted-foreground')} />
        <Select className="h-control ps-7 text-sm font-semibold" id="chat-status" name="status" value={value} disabled={pending} onChange={(event) => save(event.target.value)}>
          {labels.options.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </Select>
      </div>
      {!enhanced && (
        <SubmitButton variant="secondary" size="small">
          {labels.apply}
        </SubmitButton>
      )}
      <span role="status" className={cn('basis-full text-end text-xs empty:hidden', state === 'failed' ? 'text-destructive-on-bg' : 'text-secondary-foreground')} data-availability-state="">
        {pending ? labels.saving : state ? labels[state] : ''}
      </span>
    </form>
  );
}
