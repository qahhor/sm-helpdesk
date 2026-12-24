'use client';

import { useState, type ReactNode } from 'react';
import { Alert } from '@/ui/components/alert';
import { Checkbox } from '@/ui/components/checkbox';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';

export function Feature({ name, title, hint, initial }: { name: string; title: string; hint?: string; initial: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="inline-flex min-h-control cursor-pointer items-center gap-3 font-semibold">
        <Checkbox name={name} defaultChecked={initial} aria-describedby={hint ? name + '-hint' : undefined} />
        {title}
      </label>
      {hint && <p id={name + '-hint'} className="ps-8 text-sm text-secondary-foreground">{hint}</p>}
    </div>
  );
}

export function BudgetInput({ initial, id, name, title, zero, hint }: {
  initial: number; id: string; name: string; title: string; zero: string; hint: string;
}) {
  const [empty, setEmpty] = useState(initial === 0);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id}>{title}</Label>
      <Input id={id} name={name} type="number" min={0} max={100000} step="any" required defaultValue={initial}
        onChange={e => setEmpty(e.target.valueAsNumber === 0)} aria-describedby={id + '-hint'} />
      <div id={id + '-hint'} className="text-sm text-secondary-foreground">
        {empty ? <div data-zero-budget=""><Alert tone="info">{zero}</Alert></div> : hint}
      </div>
    </div>
  );
}

// Подпись рядом с флажком описывает выбор в форме. Итоговые ограничения показывает сводка.
export function Exclusion({ value, initial, children, off, on, auto }: {
  value: string; initial: boolean; children: ReactNode; off: string; on: string; auto?: string;
}) {
  const [excluded, setExcluded] = useState(initial);
  return (
    <label className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-control border border-border p-3 has-checked:border-primary has-checked:bg-selected">
      <span className="flex min-h-control items-center gap-2 font-medium">
        <Checkbox name="triageFieldsOff" value={value} checked={excluded} onChange={e => setExcluded(e.target.checked)} />
        {children}
      </span>
      <StatusLabel className="self-start whitespace-normal" tone={auto ? 'orange' : excluded ? 'blue' : 'gray'}>
        {auto ?? (excluded ? off : on)}
      </StatusLabel>
    </label>
  );
}
