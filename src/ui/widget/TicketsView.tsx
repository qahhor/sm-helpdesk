'use client';

import { useEffect, useState } from 'react';
import { Input } from '@/ui/components/input';
import { EmptyState } from '@/ui/components/EmptyState';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { STATUS_TONE } from '@/ui/ticket-status';
import { formatDateTime } from '@/i18n/format';
import { useDeviceTimeZone } from '@/ui/shell/TimeZoneCookie';
import { fill, useWidget } from './session';
import { formatTicketRef } from '@/lib/ticket-ref';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { PageTitle } from '@/ui/components/typography';
import { YourTurn } from './YourTurn';

// "Мои обращения" в виджете (план M6, задача 6; FR-WG-06, решение 13): обращения пользователя в этой организации,
// новые изменения первыми, по 20 на страницу. Данные из GET /api/embed/tickets по токену виджета.

type Row = { number: number; title: string; status: keyof typeof STATUS_TONE; modifiedOn: string };

// UX6, К8 (решение 0319): у строки дата последнего изменения в поясе устройства; сбой загрузки назван своим текстом
// с кнопкой "Повторить", в том числе у "Показать ещё".

export function TicketsView() {
  const l = useWidget().labels;
  const [q,setQ] = useState('');
  const [composing,setComposing] = useState(false);
  const [query,setQuery] = useState('');
  useEffect(() => {
    if (composing) return;
    const timer = setTimeout(() => setQuery(q.trim()),250);
    return () => clearTimeout(timer);
  },[q,composing]);
  const short = q.trim().length > 0 && q.trim().length < 3 && !/^\d+$/.test(q.trim());
  return <section className="flex flex-col gap-3" data-testid="widget-tickets">
    <PageTitle>{l['tickets.title']}</PageTitle>
    <Input type="search" value={q} aria-label={l['tickets.searchTickets']} placeholder={l['tickets.searchTickets']}
      maxLength={100} onChange={e=>setQ(e.target.value)} onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
      onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing) setQuery(q.trim());}}/>
    {short ? <p role="status">{l['tickets.searchHint']}</p> : query !== q.trim() ? <p role="status">{l['panel.waiting']}</p> :
      <MatchingTickets key={query} query={query}/>}
  </section>;
}

type TicketPage = { items: Row[]; nextCursor: string | null; searchBasic?: boolean };

function MatchingTickets({query}:{query:string}) {
  const w = useWidget();
  const l = w.labels;
  const device = useDeviceTimeZone();
  const locale = w.locale === 'uz' || w.locale === 'en' ? w.locale : 'ru';
  const [rows, setRows] = useState<Row[] | null>(null);
  const [basic, setBasic] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  // Что повторить после сбоя: первую страницу (null) или следующую по курсору.
  const [failed, setFailed] = useState<{ after: string | null } | null>(null);

  const fetchPage = async (after: string | null): Promise<TicketPage | null> => {
    const params = new URLSearchParams();
    if (after) params.set('cursor',after);
    if (query) params.set('q',query);
    const response = await w.request('/api/embed/tickets' + (params.size ? '?' + params : '')).catch(() => null);
    return response?.ok ? ((await response.json()) as TicketPage) : null;
  };
  const show = (page: TicketPage | null, after: string | null) => {
    if (!page) return setFailed({ after });
    setFailed(null);
    setRows((current) => [...(after ? (current ?? []) : []), ...page.items]);
    setBasic(!!page.searchBasic);
    setCursor(page.nextCursor);
  };
  const load = (after: string | null) => void fetchPage(after).then((page) => show(page, after));

  useEffect(() => {
    let live = true;
    fetchPage(null).then((page) => live && show(page, null));
    return () => {
      live = false;
    };
    // Список загружается один раз при открытии экрана.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      {failed && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-sm text-destructive-on-bg">{l['tickets.loadFailed']}</p>
          <Button variant="secondary" size="small" onClick={() => load(failed.after)}>
            {l['tickets.retry']}
          </Button>
        </div>
      )}
      {rows === null && !failed && <p role="status" className="text-secondary-foreground">{l['panel.waiting']}</p>}
      {basic && <p role="status" className="text-sm text-secondary-foreground">{l['tickets.searchBasic']}</p>}
      {query && rows?.length === 0 && <p role="status">{l['tickets.notFoundSearch']}</p>}
      {!query && rows?.length === 0 && <EmptyState title={l['tickets.emptyTitle'] ?? ''} text={l['tickets.emptyText'] ?? ''} />}
      {rows && rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.number}>
              <Card asChild className="flex w-full flex-col items-start gap-1.5 p-3 text-start hover:bg-card-soft">
              <button type="button" onClick={() => w.nav.ticket(row.number)}>
                {/* Строка номера по холсту (метка В4; план U2, шаг U2-7г): номер ссылкой, время, "Ваш ход" справа. */}
                <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm text-secondary-foreground">
                  <span className="font-semibold text-link">{formatTicketRef(row.number)}</span>
                  <span>{fill(l['tickets.changed'] ?? '', { when: formatDateTime(new Date(row.modifiedOn), locale, device) })}</span>
                  {row.status === 'waiting_customer' && <YourTurn label={l['page.turn.client'] ?? ''} />}
                </span>
                <span className="font-semibold break-words">{row.title}</span>
                <TicketStatusLabel status={row.status} label={l[`statuses.${row.status}`] ?? ''} />
              </button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {cursor && !failed && (
        <Button variant="secondary" onClick={() => load(cursor)}>
          {l['tickets.more']}
        </Button>
      )}
    </>
  );
}
