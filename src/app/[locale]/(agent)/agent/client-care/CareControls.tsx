'use client';

import { useRef, useState, type ReactNode } from 'react';
import { AlarmClock, Flame, Search, UserRound } from 'lucide-react';
import { compileSearch } from '@/lib/search';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { toSupportInput } from '../../../datetime-input';

type Pair = readonly [string, string];
type Quick = 'mine' | 'risk' | 'overdue';

export function QuickFilters({ selected, counts, owners, ownerId, labels, children }: {
  children: ReactNode;
  selected: Record<Quick, boolean>;
  counts: Record<Quick, number> | null;
  owners: Pair[];
  ownerId?: string;
  labels: Record<Quick | 'owner' | 'any' | 'quick' | 'scope', string>;
}) {
  const mine = useRef<HTMLInputElement>(null);
  const owner = useRef<HTMLSelectElement>(null);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={labels.quick}>
      {(['mine', 'overdue', 'risk'] as const).map(key => {
        if (!counts && key !== 'mine') return null;
        const Icon = key === 'mine' ? UserRound : key === 'risk' ? Flame : AlarmClock;
        return (
          <Label key={key} className="inline-flex min-h-control-small max-w-full cursor-pointer items-center gap-2 rounded-chip border border-border px-2 tablet:px-3 py-1 text-xs font-medium hover:border-ring has-checked:border-primary has-checked:bg-selected has-checked:text-selected-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring">
            <input ref={key === 'mine' ? mine : undefined} type="checkbox" name={key} value="1" defaultChecked={selected[key]}
              className="size-4 shrink-0 accent-primary" onChange={e => {
                if (key === 'mine' && e.target.checked && owner.current) owner.current.value = '';
              }} />
            <Icon aria-hidden className={'hidden size-4 shrink-0 tablet:block ' + (key === 'risk' ? 'text-label-orange-fg' : key === 'overdue' ? 'text-destructive-on-bg' : 'text-link')} />
            {labels[key]}
            {counts && <span aria-hidden title={labels.scope} className="font-semibold tabular-nums">{counts[key]}</span>}
          </Label>
        );
      })}
      <Label className="flex min-w-0 items-center gap-2 text-xs text-secondary-foreground max-tablet:flex-1 max-tablet:basis-44 tablet:ms-auto">
        <span className="sr-only">{labels.owner}</span>
        <Select name="ownerId" ref={owner} className="h-control-small min-w-0 text-sm text-foreground max-tablet:px-2 max-tablet:text-xs tablet:max-w-60" defaultValue={ownerId || ''}
          onChange={e => { if (e.target.value && mine.current) mine.current.checked = false; }}>
          <option value="">{labels.any}</option>
          {owners.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </Select>
      </Label>
      {children}
    </div>
  );
}

// Ручной сигнал использует ровно те же организации пилота, что и очередь.
export function OrgPicker({ choices, initial, labels }: {
  choices: { id: string; name: string; company: string | null }[];
  initial?: string;
  labels: Record<'org' | 'search' | 'choose' | 'empty', string>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [q, setQuery] = useState('');
  const [id, setId] = useState(initial ?? '');
  useTypedBeforeHydration(input, true, setQuery);
  const name = compileSearch(q, 'name');
  const needle = q.toLowerCase().trim();
  const shown = choices.flatMap(row => {
    const company = row.company?.toLowerCase();
    const rank = company === needle ? -1 : name(row.name) ?? (company?.includes(needle) ? 2 : null);
    return rank === null ? [] : [{ row, rank }];
  }).sort((a, b) => a.rank - b.rank).map(item => item.row);
  return (
    <div className="grid w-full min-w-0 gap-2 tablet:grid-cols-2">
      <Label className="grid min-w-0 gap-1">
        {labels.search}
        <span className="relative">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={input} className="ps-9" type="search" maxLength={100} value={q} onChange={e => setQuery(e.target.value)} />
        </span>
      </Label>
      <Label className="grid min-w-0 gap-1">
        {labels.org}
        <Select name="orgId" hasOwnSearch required value={shown.some(row => row.id === id) ? id : ''} onChange={e => setId(e.target.value)}>
          <option value="">{shown.length ? labels.choose : labels.empty}</option>
          {shown.map(row => (
            <option key={row.id} value={row.id}>
              {row.name}{choices.some(other => row.name === other.name && row.id !== other.id) && ' · ' + (row.company || row.id.slice(-8))}
            </option>
          ))}
        </Select>
      </Label>
    </div>
  );
}

export function NextTime({ labels, minimum }: { labels: Record<'title' | 'quick' | 'hour' | 'tomorrow' | 'later', string>; minimum: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="grid w-full min-w-0 gap-2">
      <Label className="grid min-w-0 gap-1">{labels.title}
        <Input ref={input} type="datetime-local" name="nextOn" min={minimum} required className="min-w-0" />
      </Label>
      <div role="group" aria-label={labels.quick} className="flex flex-wrap gap-1">
        {([[1, labels.hour], [24, labels.tomorrow], [72, labels.later]] as const).map(([hours, text]) => (
          <Button key={hours} data-preset={hours} variant="ghost" size="small" className="bg-card-soft px-2 text-xs text-link" onClick={() => {
            if (!input.current) return;
            input.current.value = toSupportInput(new Date(Date.now() + hours * 3600_000));
            input.current.focus();
          }}>{text}</Button>
        ))}
      </div>
    </div>
  );
}
