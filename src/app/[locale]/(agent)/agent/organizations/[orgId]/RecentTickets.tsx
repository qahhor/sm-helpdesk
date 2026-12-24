'use client';

import { ArrowUpRight, RotateCcw, Search } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import type { HistoryCursor } from '@/modules/hdt/api/history';
import { ChannelIcon } from '@/ui/agent/ChannelIcon';
import { cn } from '@/ui/cn';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { Button } from '@/ui/components/button';
import { CardHeader } from '@/ui/components/card';
import { Table, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { TicketRef } from '@/ui/components/TicketRef';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { SectionTitle } from '@/ui/components/typography';
import { noFilters, queueHref, readTicketFilters, ticketParams, tooShort, type ticketRow, type TicketFilters, type TicketOptions } from './ticket-filter';
import { ticketSearchAction } from './ticket-search-actions';

type Page = { rows: ReturnType<typeof ticketRow>[]; next?: HistoryCursor };
type State = {
  filters: TicketFilters;
  page?: Page;
  request?: { delay: number };
  error?: 'failed' | 'rate';
};
type Labels = Record<'heading' | 'hint' | 'queue' | 'search' | 'states' | 'sources' | 'reset' | 'empty' | 'caption' |
  'title' | 'status' | 'created' | 'short' | 'loading' | 'more' | 'count' | 'failed' | 'retry' | 'rate', string>;
const cell = '@max-2xl:h-auto @max-2xl:p-0';

export function RecentTickets({ orgId, userId, initial, options, labels, children }: {
  orgId: string; userId?: string; initial: Page; options: TicketOptions; labels: Labels; children: ReactNode;
}) {
  const params = useSearchParams();
  const input = useRef<HTMLInputElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const runNow = useRef<(() => void) | null>(null);
  const focusTicket = useRef<number | null>(null);
  const [{ filters, page, request, error }, setState] = useState<State>(() => {
    const filters = readTicketFilters(params, options);
    return initial.rows.length && (filters.q || filters.status || filters.source)
      ? { filters, request: tooShort(filters.q) ? undefined : { delay: 0 } }
      : { filters: noFilters, page: initial };
  });
  const { q, status, source } = filters;
  const all = labels.queue && queueHref(orgId, filters);
  const change = (filters: TicketFilters, delay = 0, composing = false) => {
    setState({ filters, request: composing || tooShort(filters.q) ? undefined : { delay } });
    if (composing) return;
    const url = new URL(window.location.href);
    url.search = ticketParams(url.searchParams, filters).toString();
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  };
  useTypedBeforeHydration(input, true, q => change({ ...filters, q }, 250));

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    const finish = (next: State) => setState(current => current.request === request ? next : current);
    const run = () => {
      clearTimeout(timer);
      runNow.current = null;
      startTransition(async () => {
        try {
          const result = await ticketSearchAction({
            orgId, userId, q, status: status || undefined, source: source || undefined,
            before: page?.next,
          });
          if (cancelled) return;
          if (result.error) return finish({ filters, page, error: result.error });
          if (more.current && document.activeElement === more.current) focusTicket.current = result.rows[0]?.number ?? null;
          finish({ filters, page: { rows: [...(page?.rows ?? []), ...result.rows], next: result.next } });
        } catch {
          // Доступ к карточке мог измениться. Повтор заново проверит первую страницу.
          if (!cancelled) finish({ filters, error: 'failed' });
        }
      });
    };
    runNow.current = run;
    const timer = setTimeout(run, request.delay);
    return () => { cancelled = true; clearTimeout(timer); runNow.current = null; };
  }, [request, page, filters, orgId, userId, q, status, source]);

  useLayoutEffect(() => {
    if (focusTicket.current !== null && (document.activeElement === document.body || document.activeElement === more.current)) {
      input.current?.closest('[data-search-scope]')?.querySelector<HTMLElement>(`[data-history-ticket="${focusTicket.current}"]`)?.focus();
    }
    focusTicket.current = null;
  }, [page]);

  const picker = (key: 'status' | 'source', label: string) => (
    <FilterPill id={`recent-${key}`} label={label} active={!!filters[key]} className="min-w-0 max-w-full">
      <Select id={`recent-${key}`} value={filters[key]} onChange={e => change({ ...filters, [key]: e.target.value })} className={cn(PILL_SELECT, 'min-w-0 max-w-full')}>
        <option value="">{label}</option>
        {Object.entries(options[key]).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </Select>
    </FilterPill>
  );
  return (
    <>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div className="grid gap-1">
          <SectionTitle>{labels.heading}</SectionTitle>
          {labels.hint && <p className="text-xs text-secondary-foreground">{labels.hint}</p>}
        </div>
        {all && <Link href={all} prefetch={false} data-testid={userId ? 'person-all-tickets' : 'org-all-tickets'}
          className="inline-flex min-h-control-small items-center gap-1 text-sm font-semibold text-link hover:underline">
          {labels.queue}<ArrowUpRight aria-hidden className="size-4" />
        </Link>}
      </CardHeader>
      {children}
      {!!initial.rows.length && <div role="search" aria-label={labels.caption} className="flex min-w-0 flex-wrap items-center gap-2 px-4 pb-3">
        <div className="relative min-w-0 grow basis-48 @max-2xl:basis-full">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={input} type="search" autoComplete="off" value={q}
            onChange={e => change({ ...filters, q: e.target.value }, 250, (e.nativeEvent as InputEvent).isComposing)}
            onCompositionStart={() => setState({ filters })}
            onCompositionEnd={e => change({ ...filters, q: e.currentTarget.value }, 250)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) runNow.current?.(); }}
            maxLength={120} aria-label={labels.search} placeholder={labels.search} className="h-control ps-9" />
        </div>
        {picker('status', labels.states)}
        {picker('source', labels.sources)}
        <span role="status" className="text-xs text-secondary-foreground tabular-nums">
          {request ? labels.loading : tooShort(q) ? labels.short : !error && page && <>{labels.count} {page.rows.length}{page.next ? '+' : ''}</>}
        </span>
        {(q || status || source) && <Button variant="ghost" size="small" onClick={() => { change(noFilters); input.current?.focus(); }} title={labels.reset} aria-label={labels.reset}>
          <RotateCcw aria-hidden className="size-4" />
        </Button>}
      </div>}
      {error && <div role="alert" className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm">
        {labels[error]}
        <Button size="small" variant="secondary" onClick={() => { input.current?.focus(); setState({ filters, page, request: { delay: 0 } }); }}>{labels.retry}</Button>
      </div>}
      {!!initial.rows.length && page?.rows.length === 0 && <p className="border-t border-border p-4 text-sm text-secondary-foreground">{labels.empty}</p>}
      {page && page.rows.length > 0 && (
        <Table className="@max-2xl:block">
          <caption className="sr-only">{labels.caption}</caption>
          <THead className="@max-2xl:sr-only">
            <tr><Th>{labels.title}</Th><Th>{labels.status}</Th><Th className="text-end">{labels.created}</Th></tr>
          </THead>
          <tbody className="@max-2xl:block">
            {page.rows.map(row => (
              <Tr key={row.number} data-ticket-source={row.source} className="group relative @max-2xl:flex @max-2xl:flex-wrap @max-2xl:items-center @max-2xl:justify-between @max-2xl:gap-2 @max-2xl:p-3">
                <Td className={cn(cell, 'min-w-0 @max-2xl:w-full @2xl:w-1/2 @2xl:ps-4')}>
                  <div className="mb-0.5 flex flex-wrap items-center gap-x-3">
                    <TicketRef number={row.number} attrs={{ 'data-history-ticket': String(row.number) }} className="after:absolute after:inset-0 group-hover:underline" />
                    <span className="inline-flex items-center gap-1 text-xs text-secondary-foreground"><ChannelIcon kind={row.source} />{options.source[row.source]}</span>
                  </div>
                  <span className="font-medium wrap-anywhere">{row.title}</span>
                </Td>
                <Td className={cell}><TicketStatusLabel status={row.status} label={options.status[row.status]!} /></Td>
                <Td className={cn(cell,'text-end text-xs text-secondary-foreground tabular-nums @2xl:pe-4')}>
                  <time dateTime={row.stamp}>{row.time}</time>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {page?.next && !error && <div className="flex justify-center p-3">
        <Button ref={more} variant="secondary" aria-disabled={!!request}
          onClick={() => { if (!request) setState({ filters, page, request: { delay: 0 } }); }}>{labels.more}</Button>
      </div>}
    </>
  );
}
