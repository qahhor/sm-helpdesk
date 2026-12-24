'use client';

import { Flag, SlidersHorizontal, UserRoundMinus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';

// Поля остаются в одной GET-форме. Скрытие на телефоне сохраняет выбранные значения.
export function QueueFilters({ label, sort, children }: { label: string; sort: ReactNode; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <div className="col-span-2 flex min-w-0 items-center gap-2 tablet:col-span-1 tablet:col-start-2 tablet:row-start-1">
        {sort}
        <Button type="button" variant="secondary" className="px-3 tablet:hidden" aria-expanded={expanded} aria-controls="queue-filters" onClick={() => setExpanded(!expanded)}>
          <SlidersHorizontal aria-hidden className="size-4" />
          {label}
        </Button>
      </div>
      <div
        id="queue-filters"
        className={cn(
          'col-span-full min-w-0 grid-cols-2 gap-2 tablet:flex tablet:flex-wrap tablet:items-center',
          expanded ? 'grid' : 'hidden',
        )}
      >
        {children}
      </div>
    </>
  );
}

// Берём текущую форму, чтобы в запрос попали также ещё не отправленные текст и условия.
export function QuickFilters({ urgent, unassigned, urgentLabel, unassignedLabel, className }: {
  urgent: boolean;
  unassigned: boolean;
  urgentLabel: string;
  unassignedLabel: string;
  className: string;
}) {
  const options = [
    { field: 'priority', value: 'p1', active: urgent, label: urgentLabel, Icon: Flag },
    { field: 'assignee', value: 'none', active: unassigned, label: unassignedLabel, Icon: UserRoundMinus },
  ];
  return (
    <div className={cn('flex-wrap items-center gap-2', className)}>
      {options.map(({ field, value, active, label, Icon }) => (
        <Button
          key={field}
          type="button"
          form="queue-search"
          size="small"
          variant="ghost"
          data-quick-filter={field}
          aria-pressed={active}
          onClick={(event) => {
            const form = event.currentTarget.form;
            const select = form?.elements.namedItem(field);
            if (!form || !(select instanceof HTMLSelectElement)) return;
            select.value = active ? '' : value;
            form.requestSubmit();
          }}
          className={cn(
            'border px-2 text-xs font-medium',
            active ? 'border-primary bg-selected text-selected-foreground hover:bg-selected' : 'border-border bg-card text-secondary-foreground',
          )}
        >
          <Icon aria-hidden className={cn('size-4', field === 'priority' && 'text-destructive-on-bg')} />
          {label}
        </Button>
      ))}
    </div>
  );
}
