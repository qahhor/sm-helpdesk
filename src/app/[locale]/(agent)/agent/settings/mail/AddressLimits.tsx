'use client';

import { useState } from 'react';
import { Card } from '@/ui/components/card';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { unblockAction, unsuppressAction } from './actions';

type Props = {
  kind: 'blocked' | 'suppressed';
  labels: Record<'title' | 'intro' | 'empty' | 'remove' | 'search' | 'nothing' | 'cancel' | 'limit', string>;
  rows: { address: string; since: string; question: string; reason?: string; detail?: string | null }[];
};

// Поиск только среди показанных строк. Адреса не записываются в историю браузера.
export function AddressLimits({ kind, rows, labels: l }: Props) {
  const [q, setQ] = useState('');
  const filtered = rows.filter(row => row.address.toLowerCase().includes(q.trim().toLowerCase()));
  const id = 'mail-' + kind;
  return (
    <Card asChild className="flex min-w-0 flex-col gap-3 p-4">
      <section aria-labelledby={id} data-mail-suppressed={kind === 'suppressed' ? '' : undefined}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={id} className="font-semibold">{l.title}</h2>
          <StatusLabel tone={rows.length ? 'orange' : 'gray'}>{q ? filtered.length + ' / ' : ''}{rows.length}</StatusLabel>
        </div>
        <p className="text-sm text-secondary-foreground">{l.intro}</p>
        {rows.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={id + '-q'}>{l.search}</Label>
            <Input id={id + '-q'} type="search" value={q} onChange={e => setQ(e.target.value)} autoComplete="off" />
            {rows.length >= 500 && <p className="text-xs text-secondary-foreground">{l.limit}</p>}
          </div>
        )}
        {!filtered.length ? <p className="text-sm text-muted-foreground" aria-live="polite">{rows.length ? l.nothing : l.empty}</p> : (
          <ul className="divide-y divide-border" aria-label={l.title}>
            {filtered.map(row => (
              <li key={row.address} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1 wrap-anywhere">
                  <span className="font-semibold">{row.address}</span>
                  <span className="text-secondary-foreground">{row.since}</span>
                  {row.reason && <span>{row.reason}{row.detail ? ': ' + row.detail : ''}</span>}
                </div>
                <form action={kind === 'blocked' ? unblockAction : unsuppressAction} className="min-w-0 max-w-full wrap-anywhere">
                  <input type="hidden" name="address" value={row.address} />
                  <ConfirmSubmit label={l.remove} ariaLabel={l.remove + ' ' + row.address} question={row.question}
                    confirm={l.remove} cancel={l.cancel} size="small" className="h-auto min-h-control-small max-w-full whitespace-normal" />
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Card>
  );
}
