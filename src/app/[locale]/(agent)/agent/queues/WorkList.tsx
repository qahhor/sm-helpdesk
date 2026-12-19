import { X } from 'lucide-react';
import { use, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { Button } from '@/ui/components/button';
import type { Labels, Result } from './WorkSwitcher';

export default function WorkList({ initial, labels, current, close, remove }: {
  initial: Promise<Result | null>; labels: Labels; current: number | undefined;
  close: () => void; remove: (number: number) => void;
}) {
  const [data, setData] = useState(use(initial));
  const [drafts, setDrafts] = useState(false);
  if (!data) return <p role="alert">{labels.failed}</p>;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button size="small" variant={drafts ? 'ghost' : 'secondary'} aria-pressed={!drafts} onClick={() => setDrafts(false)}>{labels.open}</Button>
        <Button size="small" variant={drafts ? 'secondary' : 'ghost'} aria-pressed={drafts} onClick={() => setDrafts(true)}>{labels.drafts}</Button>
      </div>
      <div className="min-h-0 overflow-y-auto">
        {!(drafts ? data.drafts : data.open).length && <p role="status">{labels.empty}</p>}
        {(drafts ? data.drafts : data.open).map((row) => (
          <div key={row.number} className="flex items-center gap-2 border-b border-border text-sm last:border-0">
            <Link data-open-ticket={row.number} href={ticketPath(row.number)} prefetch={false} onNavigate={close}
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
              remove(row.number);
              setData({ ...data, open: data.open.filter((t) => t.number !== row.number) });
            }}><X className="size-4" aria-hidden /></Button>}
          </div>
        ))}
        {drafts && data.more && <p className="mt-3 text-sm">{labels.more}</p>}
      </div>
    </>
  );
}
