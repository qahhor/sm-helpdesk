import type { ReactNode } from 'react';
import type { Dates } from '@/i18n/dates';
import { cn } from '@/ui/cn';

// Обе ленты получают готовую дату и время с сервера в поясе рабочего места.
export function threadTime(d: Dates, date: Date) {
  return (
    <time dateTime={date.toISOString()} title={d.dateTime(date)} className="text-xs tabular-nums text-secondary-foreground">
      {d.time(date)}
    </time>
  );
}

export function threadDay(d: Dates, at: Date, previous?: Date) {
  if (previous && d.dayOffset(previous) === d.dayOffset(at)) return null;
  return (
    <div className="mb-3 text-center text-xs font-medium text-muted-foreground">
      <time dateTime={at.toISOString()} title={d.dateTime(at)}>{d.date(at)}</time>
    </div>
  );
}

// Сторона сообщения определяется источником, а не именем. Заметка всегда выделена отдельно.
export function ThreadMessage({ name, author, internal = false, id, timestamp, badges, details, children }: {
  name: string;
  author: string;
  internal?: boolean;
  id?: string;
  timestamp: ReactNode;
  badges?: ReactNode;
  details?: ReactNode;
  children: ReactNode;
}) {
  const outgoing = !internal && (author === 'staff' || author === 'agent' || author === 'ai');
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
  return (
    <div className={cn('flex min-w-0 items-end gap-2', outgoing && 'flex-row-reverse')} data-side={internal ? 'note' : author}>
      {!internal && (
        <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center rounded-chip text-xs font-semibold',
          outgoing ? 'bg-primary text-primary-foreground' : 'bg-background text-secondary-foreground')}>
          {initials}
        </span>
      )}
      <article
        id={id}
        data-internal={internal ? '' : undefined}
        className={cn(
          'flex min-w-0 scroll-mt-header flex-col gap-1.5 rounded-card px-3 py-2.5 text-sm leading-relaxed wrap-anywhere',
          internal ? 'flex-1 bg-warning-bg tablet:mx-10' : 'tablet:max-w-5/6',
          !internal && (outgoing ? 'rounded-ee-bubble-tail bg-selected' : 'rounded-es-bubble-tail bg-background'),
        )}
      >
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-secondary-foreground">
          {badges}
          <span className="font-semibold text-foreground">{name}</span>
          {timestamp}
          {details}
        </p>
        {children}
      </article>
    </div>
  );
}
