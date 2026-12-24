'use client';

import { FindInView } from '@/ui/components/FindInView';
import { ArrowDownToLine, PencilLine, LockKeyhole, MessagesSquare, Paperclip } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { threadRows, type ThreadFilter, type ThreadItem } from './workspace';

// Переход к исходному полю сохраняет права и контроль версии в одном месте.
export function FieldJump({ target, label, children }: { target: 'ctl-assignee' | 'ctl-priority'; label: string; children: ReactNode }) {
  return (
    <a
      href={'#' + target}
      data-field-jump={target}
      aria-describedby={target + '-jump-hint'}
      title={label}
      className="inline-flex min-h-control-small min-w-0 max-w-full items-center gap-1.5 rounded-control border border-border bg-card px-2 text-sm font-medium text-foreground hover:border-primary hover:bg-selected focus-visible:ring-2 focus-visible:ring-ring"
      onClick={(event) => {
        const input = document.getElementById(target);
        if (!input || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const panel = input.closest('details');
        if (panel) panel.open = true;
        input.focus({ preventScroll: true });
        input.scrollIntoView({ block: 'center' });
      }}
    >
      <span id={target + '-jump-hint'} hidden>{label}</span>
      {children}
      <PencilLine aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </a>
  );
}

type Row = ThreadItem & { key: string; day: string; date: ReactNode; node: ReactNode };
const filters = ['all', 'dialog', 'note', 'files'] as const;
const icons = { all: null, dialog: MessagesSquare, note: LockKeyhole, files: Paperclip };

export function ThreadHistory({ rows, labels, children, compact }: {
  rows: Row[];
  labels: Record<ThreadFilter | 'label' | 'latest' | 'partial', string>;
  children: ReactNode;
  compact: boolean;
}) {
  const [view, setView] = useState<ThreadFilter>('all');
  const filtered = threadRows(rows, view);
  const active = filtered.length ? view : 'all';
  const visible = filtered.length ? filtered : rows;
  const latest = visible.findLast((row) => row.kind !== 'event');
  return (
    <div className="flex min-w-0 flex-1 flex-col" data-history={active} data-search-scope="">
      <FindInView />
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border px-2 py-1.5 tablet:px-3">
          <div role="group" aria-label={labels.label} className="flex min-w-0 flex-wrap items-center gap-0.5">
            {filters.map((key) => {
              const Icon = icons[key];
              const count = threadRows(rows, key).length;
              if (!count) return null;
              return (
                <Button key={key} size="small" variant="ghost" data-history-filter={key} aria-pressed={active === key}
                  onClick={() => setView(key)}
                  className={cn(
                    'gap-1.5 px-1.5 text-xs font-medium tablet:px-2.5 tablet:text-sm',
                    active === key ? 'bg-selected font-semibold text-selected-foreground hover:bg-selected' : 'text-secondary-foreground',
                  )}>
                  {Icon && <Icon aria-hidden className="hidden size-4 tablet:block" />}
                  {labels[key]}
                  {key !== 'all' && <span aria-hidden className="hidden rounded-chip bg-card-soft px-1.5 text-xs tabular-nums tablet:block">{count}</span>}
                </Button>
              );
            })}
          </div>
          {visible.length > 1 && (
            <Button variant="ghost" size="small" className="ms-auto px-2" title={labels.latest} aria-label={labels.latest}
              onClick={() => {
                const last = document.getElementById('latest-message');
                last?.focus({ preventScroll: true });
                last?.scrollIntoView({ block: 'center' });
              }}>
              <ArrowDownToLine aria-hidden className="size-4" />
            </Button>
          )}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-3 px-2 py-3 tablet:px-4" data-timeline="">
        {children}
        {active !== 'all' && labels.partial && <p className="text-xs text-muted-foreground">{labels.partial}</p>}
        {visible.map((row, index) => (
          <div data-search-entry="" key={row.key} id={row === latest ? 'latest-message' : undefined} tabIndex={row === latest ? -1 : undefined}
            className="scroll-mt-header rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {row.day !== visible[index - 1]?.day && row.date}
            {row.node}
          </div>
        ))}
      </div>
    </div>
  );
}
