'use client';

import { PanelsTopLeft, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { workAction } from './work-actions';

type Labels = Record<'title' | 'open' | 'drafts' | 'remove' | 'fresh' | 'draft' | 'empty' | 'more' | 'failed' | 'loading' | 'close', string>;
type Result = Awaited<ReturnType<typeof workAction>>;

function read(key: string): number[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(ids) ? [...new Set<number>(ids.filter((item) => Number.isSafeInteger(item) && item > 0))].slice(0, 30) : [];
  } catch { return []; }
}
function save(key: string, ids: number[]) {
  try { sessionStorage.setItem(key, JSON.stringify(ids)); } catch { /* Личные черновики доступны и без хранилища. */ }
}

export function WorkSwitcher({ user, current, labels }: { user: string; current?: number; labels: Labels }) {
  const key = 'hub:open:' + user;
  const [data, setData] = useState<Result | null>();
  const [drafts, setDrafts] = useState(false);
  const request = useRef(0);
  useEffect(() => {
    if (current) save(key, [current, ...read(key).filter((id) => id !== current)].slice(0, 30));
  }, [key, current]);

  return (
    <Dialog onOpenChange={(open) => {
      const token = ++request.current;
      setData(undefined);
      setDrafts(false);
      if (open) void workAction(read(key)).catch(() => null).then((result) => {
        if (token === request.current) setData(result);
      });
    }}>
      <DialogTrigger asChild>
        <Button size="small" variant="ghost" title={labels.title} aria-label={labels.title}>
          <PanelsTopLeft className="size-4" aria-hidden />
          <span className="max-wide:sr-only">{labels.open}</span>
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={labels.close} aria-describedby={undefined} onKeyDown={(event) => event.stopPropagation()}>
        <DialogTitle className="pe-10">{labels.title}</DialogTitle>
        <div className="flex flex-wrap gap-2">
          <Button size="small" variant={drafts ? 'ghost' : 'secondary'} aria-pressed={!drafts} onClick={() => setDrafts(false)}>{labels.open}</Button>
          <Button size="small" variant={drafts ? 'secondary' : 'ghost'} aria-pressed={drafts} onClick={() => setDrafts(true)}>{labels.drafts}</Button>
        </div>
        {data == null ? <p role="status">{data === null ? labels.failed : labels.loading}</p> : (
          <div className="min-h-0 overflow-y-auto">
            {!(drafts ? data.drafts : data.open).length && <p role="status">{labels.empty}</p>}
            {(drafts ? data.drafts : data.open).map((row) => (
              <div key={row.number} className="flex items-center gap-2 border-b border-border text-sm last:border-0">
                <Link data-open-ticket={row.number} href={ticketPath(row.number)} prefetch={false}
                  aria-current={row.number === current ? 'page' : undefined}
                  className="min-w-0 flex-1 rounded-control p-2 hover:bg-card-soft aria-current:bg-selected">
                  <span className="flex flex-wrap items-center gap-2 text-xs text-link">
                    <span>{formatTicketRef(row.number)}</span>
                    {row.fresh && <strong>{labels.fresh}</strong>}
                    {row.draft && <span className="rounded-chip bg-card px-2 text-secondary-foreground">{labels.draft}</span>}
                  </span>
                  <span className="line-clamp-2 font-semibold wrap-anywhere">{row.title}</span>
                </Link>
                {!drafts && <Button size="small" variant="ghost" aria-label={labels.remove + ' ' + formatTicketRef(row.number)} onClick={() => {
                  save(key, read(key).filter((n) => n !== row.number));
                  setData({ ...data, open: data.open.filter((t) => t.number !== row.number) });
                }}><X className="size-4" aria-hidden /></Button>}
              </div>
            ))}
            {drafts && data.more && <p className="mt-3 text-sm">{labels.more}</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
