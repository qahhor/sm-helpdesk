'use client';

import { ArrowLeft, ArrowUpDown, MessagesSquare, Search, UsersRound, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { SearchLabels } from '@/ui/components/SearchField';
import { useContext, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { Input } from '@/ui/components/input';
import { PageTitle } from '@/ui/components/typography';
import { Select } from '@/ui/components/select';
import { DialogScroll } from '../queues/DialogScroll';
import { AvailabilityForm, type AvailabilityLabels } from './AvailabilityForm';
import { chatHref, chatRows, needsReply, VIEWS, type ChatLocation, type ChatRow } from './inbox';
import type { InboxData } from './load';
import { useInbox } from './useInbox';
import { ChatItem, focus, icons } from './ChatItem';

export type Labels = {
  workspace: Record<'placeholder' | 'client' | 'message' | 'state' | 'shown' | 'reset' | 'noReply' | 'unowned' | 'replied' | 'own' | 'showAll' | 'replyHint', string>;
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

// Одна панель на двух маршрутах. Отборы меняют только список, без загрузки карточки и отметки прочтения.
export function ChatInbox({ initial, location, current, labels: l }: { initial: InboxData; location: ChatLocation; current?: number; labels: Labels }) {
  const [q, setQ] = useState(location.q);
  const [composing,setComposing] = useState(false);
  const labels = useContext(SearchLabels);
  const { board, stale, refresh, apply, lookup } = useInbox(initial,q.trim(),composing);
  const { rows, me } = board;
  const compact = current !== undefined;
  const field = useRef<HTMLInputElement>(null);
  const search = useSearchParams();
  const view = VIEWS.find((value) => value === search.get('view')) ?? 'all';
  const order = search.get('order') === 'recent' ? 'recent' : 'waiting';
  const filters: ChatLocation = { view, order, q: q.trim() };
  const items = chatRows(rows, filters);
  const counts = { reply: rows.filter(needsReply).length, all: rows.length, waiting: 0, mine: 0, ai: 0 };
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
  const reset = () => {
    setQ('');
    update({ q: '', view: 'all', order: 'waiting' });
    field.current?.focus();
  };
  const controls = (
    <div className={cn('flex min-w-0 items-center gap-2', !compact && 'tablet:gap-3')}>
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input ref={field} type="search" onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)} aria-label={l.search} placeholder={l.search} title={l.workspace.placeholder} maxLength={100} value={q} className={cn('h-control px-9 text-base tablet:text-sm', !compact && 'tablet:placeholder:text-transparent')}
          onChange={(event) => setQ(event.target.value)}
          onBlur={() => update({ q: filters.q })}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') clear();
            if (event.key === 'Enter' || event.key === 'ArrowDown') {
              event.preventDefault();
              field.current?.closest('[data-chat-inbox]')?.querySelector<HTMLElement>('[data-chat]')?.focus();
            }
          }} />
        {!q && !compact && <span aria-hidden className="pointer-events-none absolute inset-x-9 top-1/2 hidden -translate-y-1/2 truncate text-sm text-muted-foreground tablet:block">{l.workspace.placeholder}</span>}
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
      {lookup && !stale && <p role="status">{labels?.loading}</p>}
      {board.limited && !lookup && <p role="status">{labels?.limited}</p>}
      {stale && <p role="alert" className="bg-warning-bg p-3 text-sm">{l.stale} <button className="font-semibold text-link" type="button" onClick={() => void refresh()}>{l.retry}</button></p>}
      {compact && !items.some((row) => row.number === current) && <p className="bg-card-soft px-3 py-2 text-sm">{l.outside} {rows.some((row) => row.number === current) && <button type="button" className="font-semibold text-link hover:underline" onClick={reset}>{l.workspace.showAll}</button>}</p>}
      {items.length ? (
        <ul aria-label={l.caption} className="divide-y divide-border">
          {items.map((row) => <ChatItem key={row.number} row={row} active={row.number === current} compact={compact} href={chatHref(filters, row.number)} labels={l} query={filters.q} now={board.now} />)}
        </ul>
      ) : (
        <div role="status" className="flex flex-col items-center gap-2 px-4 py-12 text-center">
          <span className="mb-1 flex size-12 items-center justify-center rounded-chip bg-selected text-selected-foreground"><MessagesSquare className="size-6" aria-hidden /></span>
          <p className="font-semibold">{filters.q ? l.notFound : l.emptyTitle}</p>
          {filters.q ? <button type="button" onClick={clear} className="min-h-control font-semibold text-link">{l.clear}</button> : <p className="text-sm text-secondary-foreground">{l.empty[view]}</p>}
          {!filters.q && view !== 'all' && <button type="button" onClick={reset} className="min-h-control font-semibold text-link">{l.workspace.showAll}</button>}
        </div>
      )}
    </>
  );
  return (
    <section data-chat-inbox="" aria-label={l.caption} className={cn('min-w-0 flex-col rounded-card border border-border bg-card text-sm',
      compact ? 'sticky top-header hidden max-h-below-header w-72 shrink-0 overflow-hidden laptop:flex wide:w-80' : 'flex')}>
      {compact && <a href="#dialog-thread" className="sr-only focus:not-sr-only focus:p-2 focus:text-link">{l.skip}</a>}
      <div className={cn('flex min-w-0 flex-col gap-3 p-3', !compact && 'tablet:gap-4 tablet:px-5 tablet:pt-4')}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {compact ? (
            <Link href={chatHref(filters)} className={cn('inline-flex min-h-control-small items-center gap-2 rounded-control text-base font-semibold hover:text-link', focus)} title={l.back}>
              <ArrowLeft className="size-4" aria-hidden />{l.title}
            </Link>
          ) : (
            <div className="flex items-center gap-2">
              <PageTitle>{l.title}</PageTitle>
              <span className="rounded-control bg-selected px-2 py-1 text-sm font-semibold text-selected-foreground tabular-nums">{rows.length}</span>
            </div>
          )}
          <p className={cn('flex items-center gap-1.5 text-xs text-secondary-foreground', compact ? 'order-last basis-full' : 'max-tablet:order-last max-tablet:basis-full tablet:ms-auto')} role="status">
            <UsersRound className="size-4 shrink-0" aria-hidden />{board.online}
          </p>
          {me.canGoLive && <AvailabilityForm value={me.status} labels={l.status} onSaved={apply} />}
        </div>
        <nav aria-label={l.views.label} className={cn('grid grid-cols-2 gap-1 rounded-control bg-card-soft p-1', !compact && 'tablet:flex tablet:flex-wrap tablet:gap-2')}>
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
                title={key === 'mine' ? l.capacity.replace('{count}', String(counts.mine)).replace('{max}', String(me.maxLiveChats)) : key === 'reply' ? l.workspace.replyHint : undefined}
                className={cn('flex min-h-control items-center gap-1.5 rounded-control px-2 py-1 text-xs font-medium', focus,
                  !compact && 'tablet:gap-2 tablet:px-3 tablet:text-sm',
                  key === 'reply' && 'col-span-2', key === 'reply' && !compact && 'tablet:ms-auto',
                  view === key ? 'bg-selected font-semibold text-selected-foreground' : 'text-secondary-foreground hover:bg-card')}>
                <Icon aria-hidden className={cn('size-4 shrink-0', key !== 'reply' && (compact ? 'hidden' : 'hidden tablet:block'))} />
                <span className="min-w-0 wrap-anywhere">{l.views[key]}</span>
                <span className={cn('ms-auto rounded-control px-1.5 py-0.5 text-xs font-semibold tabular-nums',
                  key === 'reply' && counts.reply > 0 ? 'bg-label-orange-bg text-label-orange-fg' : view === key ? 'bg-card' : 'bg-background')}>{counts[key]}{key === 'mine' && '/' + me.maxLiveChats}</span>
              </Link>
            );
          })}
        </nav>
        {controls}
        {filters.q && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary-foreground">
            <span>{l.workspace.shown} · {items.length} / {counts[view]}</span>
            <button className="font-semibold text-link hover:underline" type="button" onClick={reset}>{l.workspace.reset}</button>
          </div>
        )}
      </div>
      {!compact && items.length > 0 && (
        <div aria-hidden className="hidden items-center gap-4 border-t border-border bg-card-soft px-5 py-2.5 text-xs font-semibold text-secondary-foreground tablet:flex">
          <span className="w-1/4">{l.workspace.client}</span>
          <span className="flex-1">{l.workspace.message}</span>
          <span className="w-44">{l.workspace.state}</span>
          <span className="size-4" />
        </div>
      )}
      <div className="border-t border-border" />
      <DialogScroll current={current ?? 0}>{list}</DialogScroll>
    </section>
  );
}
