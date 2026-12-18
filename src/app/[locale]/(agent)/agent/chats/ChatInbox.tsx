'use client';

import { ArrowLeft, ArrowUpDown, Bot, CheckCheck, Clock3, Inbox, MessagesSquare, Search, UserRound, UsersRound, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { formatTicketRef } from '@/lib/ticket-ref';
import { cn } from '@/ui/cn';
import { Input } from '@/ui/components/input';
import { PageTitle } from '@/ui/components/typography';
import { Select } from '@/ui/components/select';
import { DialogScroll } from '../queues/DialogScroll';
import { AvailabilityForm, type AvailabilityLabels } from './AvailabilityForm';
import { chatHref, chatRows, needsReply, VIEWS, type ChatLocation, type ChatRow } from './inbox';
import type { InboxData } from './load';
import { useInbox } from './useInbox';
import { WaitTimer } from './WaitTimer';

type Labels = {
  title: string; caption: string; emptyTitle: string; wait: string;
  views: Record<ChatLocation['view'] | 'label', string>;
  states: Record<ChatRow['group'], string>;
  empty: Record<ChatLocation['view'], string>;
  status: AvailabilityLabels;
  timer: { soon: string; breached: string };
  search: string; clear: string; sort: string; waiting: string; recent: string;
  back: string; skip: string; outside: string; notFound: string; stale: string; retry: string;
  staff: string; system: string; reply: string; unassigned: string; last: string; capacity: string;
};

const icons = { all: Inbox, waiting: Clock3, mine: UserRound, ai: Bot };
const tones = { waiting: 'text-label-orange-fg', mine: 'text-label-blue-fg', ai: 'text-label-purple-fg' };
const focus = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

function ChatItem({ row, active, compact, href, labels, now }: {
  row: ChatRow; active: boolean; compact: boolean; href: string; labels: Labels; now: number;
}) {
  const name = row.contact || row.name || labels.unassigned;
  const company = row.name && row.name !== name ? row.name : '';
  const waiting = needsReply(row);
  const State = icons[row.group];
  const prefix = row.lastAuthor === 'staff' ? labels.staff : row.lastAuthor === 'ai' ? 'AI' : row.lastAuthor === 'system' ? labels.system : '';
  const preview = row.preview.trim() || row.title;
  return (
    <li>
      <Link
        data-chat={row.number}
        data-group={row.group}
        data-dialog-number={row.number}
        href={href}
        prefetch={false}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex min-w-0 items-start gap-3 border-s-4 px-3 py-3', focus,
          active ? 'border-link bg-selected text-selected-foreground' : 'border-transparent hover:bg-card-soft',
          !compact && 'tablet:items-center tablet:gap-4 tablet:px-5 tablet:py-4',
        )}
      >
        <span aria-hidden className={cn('relative flex size-9 shrink-0 items-center justify-center rounded-chip bg-card-soft text-sm font-semibold uppercase', active && 'bg-card', tones[row.group])}>
          {row.group === 'ai' ? <Bot className="size-5" /> : Array.from(name.trim())[0]}
          {waiting && <span className="absolute end-0 bottom-0 size-2.5 rounded-chip bg-link ring-2 ring-card" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-start justify-between gap-2">
            <span className="truncate font-semibold" title={[name, company].filter(Boolean).join(' · ')}>
              {name}{company && <span className="text-xs font-medium text-secondary-foreground"> · {company}</span>}
            </span>
            {row.group !== 'ai' && (
              <span className="flex max-w-1/2 items-start gap-1 text-end text-xs">
                {waiting ? <Clock3 aria-hidden className="size-3.5 shrink-0" /> : <CheckCheck aria-hidden className="size-3.5 shrink-0" />}
                <span className="sr-only">{waiting ? labels.wait : labels.last}</span>
                <WaitTimer since={new Date(row.since).toISOString()} due={row.due === null ? null : new Date(row.due).toISOString()} start={new Date(row.start).toISOString()} serverNow={now} labels={labels.timer} />
              </span>
            )}
          </span>
          <span className={cn('line-clamp-2 wrap-anywhere', waiting ? 'text-foreground' : 'text-secondary-foreground')} title={preview}>
            {prefix && <span className="font-medium">{prefix} · </span>}{preview}
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className={cn('inline-flex items-center gap-1 font-medium', tones[row.group])}>
              <State aria-hidden className="size-3.5" />
              {waiting && row.group === 'mine' ? labels.reply : labels.states[row.group]}
            </span>
            <span className="text-muted-foreground tabular-nums">{formatTicketRef(row.number)}</span>
            {!compact && row.title !== preview && <span className="hidden min-w-0 flex-1 truncate text-muted-foreground tablet:block" title={row.title}>{row.title}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

// Одна панель на двух маршрутах. Отборы меняют только список, без загрузки карточки и отметки прочтения.
export function ChatInbox({ initial, location, current, labels: l }: { initial: InboxData; location: ChatLocation; current?: number; labels: Labels }) {
  const { board, stale, refresh, apply } = useInbox(initial);
  const { rows, me } = board;
  const compact = current !== undefined;
  const field = useRef<HTMLInputElement>(null);
  const search = useSearchParams();
  const view = VIEWS.find((value) => value === search.get('view')) ?? 'all';
  const order = search.get('order') === 'recent' ? 'recent' : 'waiting';
  const [q, setQ] = useState(location.q);
  const filters: ChatLocation = { view, order, q: q.trim() };
  const items = chatRows(rows, filters);
  const counts = { all: rows.length, waiting: 0, mine: 0, ai: 0 };
  for (const row of rows) counts[row.group]++;
  const update = (patch: Partial<ChatLocation>) => {
    const params = new URLSearchParams(window.location.search);
    const next = new URLSearchParams(chatHref({ ...filters, ...patch }).split('?')[1]);
    for (const key of ['view', 'order', 'q']) {
      const value = next.get(key);
      if (value) params.set(key, value);
      else params.delete(key);
    }
    window.history.replaceState(null, '', window.location.pathname + (params.size ? '?' + params : ''));
  };
  const clear = () => {
    setQ('');
    update({ q: '' });
    field.current?.focus();
  };
  const controls = (
    <div className={cn('flex min-w-0 items-center gap-2 p-3', !compact && 'tablet:gap-3 tablet:p-4')}>
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input ref={field} aria-label={l.search} placeholder={l.search} maxLength={100} value={q} className="h-control bg-card-soft px-9 text-sm"
          onChange={(event) => setQ(event.target.value)}
          onBlur={() => update({ q: filters.q })}
          onKeyDown={(event) => {
            if (event.key === 'Escape') clear();
            if (event.key === 'Enter' || event.key === 'ArrowDown') {
              event.preventDefault();
              field.current?.closest('[data-chat-inbox]')?.querySelector<HTMLElement>('[data-chat]')?.focus();
            }
          }} />
        {q && <button type="button" onClick={clear} aria-label={l.clear} className={cn('absolute end-0 top-0 flex h-full w-9 items-center justify-center rounded-control', focus)}><X className="size-4" aria-hidden /></button>}
      </div>
      <label title={l[order]} className={cn('relative flex shrink-0 items-center justify-center rounded-control focus-within:ring-2 focus-within:ring-ring',
        compact ? 'size-control border border-input' : 'max-tablet:size-control max-tablet:border max-tablet:border-input',
        order === 'recent' && 'bg-selected text-selected-foreground')}>
        <ArrowUpDown aria-hidden className={cn('pointer-events-none absolute size-4', !compact && 'tablet:start-3')} />
        <Select aria-label={l.sort} value={order} title={l[order]}
          onChange={(event) => update({ order: event.target.value === 'recent' ? 'recent' : 'waiting' })}
          className={cn('h-control ps-9 text-sm', compact ? 'absolute inset-0 size-full px-0 opacity-0' : 'max-tablet:absolute max-tablet:inset-0 max-tablet:size-full max-tablet:px-0 max-tablet:opacity-0')}>
          <option value="waiting">{l.waiting}</option>
          <option value="recent">{l.recent}</option>
        </Select>
      </label>
    </div>
  );
  const list = (
    <>
      {stale && <p role="alert" className="p-3 text-sm">{l.stale} <button className="font-semibold text-link" type="button" onClick={() => void refresh()}>{l.retry}</button></p>}
      {compact && !items.some((row) => row.number === current) && <p className="bg-card-soft px-3 py-2 text-sm">{l.outside}</p>}
      {items.length ? (
        <ul aria-label={l.caption} className="divide-y divide-border">
          {items.map((row) => <ChatItem key={row.number} row={row} active={row.number === current} compact={compact} href={chatHref(filters, row.number)} labels={l} now={board.now} />)}
        </ul>
      ) : (
        <div role="status" className="flex flex-col items-center gap-2 px-4 py-12 text-center">
          <MessagesSquare className="mb-1 size-8 text-muted-foreground" aria-hidden />
          <p className="font-semibold">{filters.q ? l.notFound : l.emptyTitle}</p>
          {filters.q ? <button type="button" onClick={clear} className="min-h-control font-semibold text-link">{l.clear}</button> : <p className="text-sm text-secondary-foreground">{l.empty[view]}</p>}
        </div>
      )}
    </>
  );
  return (
    <section data-chat-inbox="" aria-label={l.caption} className={cn('min-w-0 rounded-card border border-border bg-card text-sm',
      compact ? 'sticky top-header hidden max-h-below-header w-72 shrink-0 flex-col overflow-hidden laptop:flex wide:w-80' : 'flex flex-col laptop:flex-row')}>
      {compact && <a href="#dialog-thread" className="sr-only focus:not-sr-only focus:p-2 focus:text-link">{l.skip}</a>}
      <div className={cn('flex min-w-0 flex-col gap-3 p-3', !compact && 'border-b border-border laptop:w-64 laptop:shrink-0 laptop:border-e laptop:border-b-0 laptop:p-4')}>
        <div className={cn('flex flex-wrap items-center justify-between gap-2', !compact && 'laptop:flex-col laptop:items-stretch')}>
          {compact ? (
            <Link href={chatHref(filters)} className={cn('inline-flex min-h-control-small items-center gap-2 rounded-control text-base font-semibold hover:text-link', focus)} title={l.back}>
              <ArrowLeft className="size-4" aria-hidden />{l.title}
            </Link>
          ) : <PageTitle>{l.title}</PageTitle>}
          {me.canGoLive && <AvailabilityForm value={me.status} labels={l.status} onSaved={apply} />}
        </div>
        <nav aria-label={l.views.label} className={cn('grid grid-cols-2 gap-1', !compact && 'tablet:grid-cols-4 laptop:grid-cols-1')}>
          {VIEWS.map((key) => {
            const Icon = icons[key];
            return (
              <Link key={key} prefetch={false} href={chatHref({ ...filters, view: key }, current)}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  update({ view: key });
                }}
                aria-current={view === key ? 'true' : undefined}
                title={key === 'mine' ? l.capacity.replace('{count}', String(counts.mine)).replace('{max}', String(me.maxLiveChats)) : undefined}
                className={cn('flex min-h-control items-center gap-1.5 rounded-control px-2 py-1 font-medium', focus, compact ? 'text-xs' : 'laptop:gap-3 laptop:px-3',
                  view === key ? 'bg-selected font-semibold text-selected-foreground' : 'text-secondary-foreground hover:bg-card-soft')}>
                <Icon aria-hidden className={cn('size-4 shrink-0', compact && 'hidden wide:block')} />
                <span className="min-w-0 wrap-anywhere">{l.views[key]}</span>
                <span className="ms-auto text-xs font-semibold tabular-nums">{counts[key]}{key === 'mine' && '/' + me.maxLiveChats}</span>
              </Link>
            );
          })}
        </nav>
        <p className={cn('flex items-center gap-2 text-xs text-secondary-foreground', !compact && 'laptop:mt-2 laptop:border-t laptop:border-border laptop:px-3 laptop:pt-4')} role="status">
          <UsersRound className="size-4 shrink-0" aria-hidden />{board.online}
        </p>
      </div>
      <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', compact && 'border-t border-border')}>
        {controls}
        <div className="border-t border-border" />
        <DialogScroll current={current ?? 0}>{list}</DialogScroll>
      </div>
    </section>
  );
}
