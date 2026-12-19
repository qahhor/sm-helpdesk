'use client';

import { UsersRound } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { formatTicketRef } from '@/lib/ticket-ref';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { teamList } from './team-actions';

const TeamBody = lazy(() => import('./TeamBody'));

export type Labels = Record<'title' | 'scope' | 'step' | 'draft' | 'link' | 'split' | 'task' | 'add' | 'share' | 'proposal' | 'use' |
  'occupied' | 'from' | 'noReply' | 'number' | 'connect' | 'remove' | 'empty' | 'message' | 'subject' | 'create' |
  'warning' | 'missing' | 'error' | 'refresh' | 'changed' | 'created' | 'loading' | 'close', string>;

export function TeamPanel({ number, labels: t, writable }: { number: number; labels: Labels; writable: boolean }) {
  const [initial, setInitial] = useState<Promise<Awaited<ReturnType<typeof teamList>> | null> | null>(null);
  const [busy, setBusy] = useState(false);

  // Начинаем загрузку кода и записей одновременно при открытии.
  return (
    <Dialog open={!!initial} onOpenChange={(next) => {
      if (!busy) setInitial(next ? teamList(number).catch(() => null) : null);
    }}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="small" aria-label={t.title} title={t.title}>
          <UsersRound aria-hidden className="size-4" /><span className="max-wide:sr-only">{t.title}</span>
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t.close} className="text-sm max-tablet:gap-3 max-tablet:p-4" onKeyDown={(event) => event.stopPropagation()}>
        <DialogTitle className="pe-8">{t.title} · {formatTicketRef(number)}</DialogTitle>
        <DialogDescription>{t.scope}</DialogDescription>
        {initial && <Suspense fallback={<p role="status">{t.loading}</p>}>
          <TeamBody number={number} labels={t} writable={writable} initial={initial}
            busy={busy} setBusy={setBusy} close={() => setInitial(null)} />
        </Suspense>}
      </DialogContent>
    </Dialog>
  );
}
