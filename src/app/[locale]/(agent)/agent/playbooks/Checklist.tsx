'use client';

import { CheckCheck, RotateCcw } from 'lucide-react';
import { Button } from '@/ui/components/button';
import { Checkbox } from '@/ui/components/checkbox';
import { cn } from '@/ui/cn';
import { highlightParts } from './catalog';

export function MatchText({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return text;
  return highlightParts(text, query).map((part, index) => part.match
    ? <mark key={index} className="bg-label-orange-bg font-semibold text-label-orange-fg">{part.text}</mark>
    : part.text);
}

export type CheckLabels = { progress: string; reset: string; complete: string };

export function Checklist({ items, labels, marked, onChange, query = '', submit = false }: {
  items: string[];
  labels: CheckLabels;
  marked: number[];
  onChange: (values: number[]) => void;
  submit?: boolean;
  query?: string;
}) {
  if (!items.length) return null;
  const complete = marked.length === items.length;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-guide-steps="">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span role="status" className={cn('flex items-center gap-1.5 text-sm font-semibold tabular-nums', complete ? 'text-label-green-fg' : 'text-secondary-foreground')}>
          {complete && <CheckCheck className="size-4" aria-hidden />}
          {complete ? labels.complete : labels.progress} · {marked.length} / {items.length}
        </span>
        <Button variant="ghost" size="small" className="text-link" disabled={!marked.length} onClick={() => onChange([])}>
          <RotateCcw className="size-3.5" aria-hidden />{labels.reset}
        </Button>
      </div>
      <div role="progressbar" aria-label={labels.progress} aria-valuemin={0} aria-valuemax={items.length}
        aria-valuenow={marked.length} className="mb-1 flex h-1.5 gap-0.5">
        {items.map((_, index) => (
          <span key={index} className={cn('flex-1 rounded-chip bg-border', index < marked.length && (complete ? 'bg-label-green-fg' : 'bg-primary'))} />
        ))}
      </div>
      <ol className="flex flex-col gap-1.5">
        {items.map((item, index) => {
          const done = marked.includes(index);
          return (
            <li key={index}>
              <label className={cn(
                'flex min-h-control cursor-pointer items-start gap-3 rounded-control border px-3 py-2.5 text-sm wrap-anywhere hover:border-ring focus-within:ring-2 focus-within:ring-ring',
                done ? 'border-ring bg-selected text-selected-foreground' : 'border-border bg-card hover:bg-card-soft',
              )}>
                <Checkbox name={submit ? 'checklist' : undefined} value={item} checked={done}
                  onChange={(event) => onChange(event.target.checked ? [...marked, index] : marked.filter((n) => n !== index))} />
                <span><MatchText text={item} query={query} /></span>
              </label>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
