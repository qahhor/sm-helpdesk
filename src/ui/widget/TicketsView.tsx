'use client';

import { useEffect, useState } from 'react';
import { EmptyState } from '@/ui/components/EmptyState';
import { Button } from '@/ui/components/button';
import { STATUS_TONE } from '@/ui/ticket-status';
import { formatDateTime } from '@/i18n/format';
import { useDeviceTimeZone } from '@/ui/shell/TimeZoneCookie';
import { fill, useWidget } from './session';
import { formatTicketRef } from '@/lib/ticket-ref';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { PageTitle } from '@/ui/components/typography';

// "Мои обращения" в виджете (план M6, задача 6; FR-WG-06, решение 13): обращения пользователя в этой организации,
// новые изменения первыми, по 20 на страницу. Данные из GET /api/embed/tickets по токену виджета.

type Row = { number: number; title: string; status: keyof typeof STATUS_TONE; modifiedOn: string };

// UX6, К8 (решение 0319): у строки дата последнего изменения в поясе устройства; сбой загрузки назван своим текстом
// с кнопкой "Повторить", в том числе у "Показать ещё".

export function TicketsView() {
  const w = useWidget();
  const l = w.labels;
  const device = useDeviceTimeZone();
  const locale = w.locale === 'uz' || w.locale === 'en' ? w.locale : 'ru';
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  // Что повторить после сбоя: первую страницу (null) или следующую по курсору.
  const [failed, setFailed] = useState<{ after: string | null } | null>(null);

  const fetchPage = async (after: string | null): Promise<{ items: Row[]; nextCursor: string | null } | null> => {
    const response = await w.request(`/api/embed/tickets${after ? `?cursor=${encodeURIComponent(after)}` : ''}`).catch(() => null);
    return response?.ok ? ((await response.json()) as { items: Row[]; nextCursor: string | null }) : null;
  };
  const show = (page: { items: Row[]; nextCursor: string | null } | null, after: string | null) => {
    if (!page) return setFailed({ after });
    setFailed(null);
    setRows((current) => [...(after ? (current ?? []) : []), ...page.items]);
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
    <section className="flex flex-col gap-3" data-testid="widget-tickets">
      <PageTitle>{l['tickets.title']}</PageTitle>
      {failed && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-sm text-destructive-on-bg">{l['tickets.loadFailed']}</p>
          <Button variant="secondary" size="small" onClick={() => load(failed.after)}>
            {l['tickets.retry']}
          </Button>
        </div>
      )}
      {rows === null && !failed && <p role="status" className="text-secondary-foreground">{l['panel.waiting']}</p>}
      {rows?.length === 0 && <EmptyState title={l['tickets.emptyTitle'] ?? ''} text={l['tickets.emptyText'] ?? ''} />}
      {rows && rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.number}>
              <button
                type="button"
                onClick={() => w.nav.ticket(row.number)}
                className="flex w-full flex-col items-start gap-1.5 rounded-card border border-border bg-card p-3 text-start hover:bg-card-soft"
              >
                {/* Строка номера по холсту (метка В4; план U2, шаг U2-7г): номер ссылкой, время, "Ваш ход" справа. */}
                <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm text-secondary-foreground">
                  <span className="font-semibold text-link">{formatTicketRef(row.number)}</span>
                  <span>{fill(l['tickets.changed'] ?? '', { when: formatDateTime(new Date(row.modifiedOn), locale, device) })}</span>
                  {row.status === 'waiting_customer' && (
                    <span data-your-turn="" className="ms-auto rounded-chip bg-primary px-2 text-xs font-bold text-primary-foreground">
                      {l['page.turn.client']}
                    </span>
                  )}
                </span>
                <span className="font-semibold break-words">{row.title}</span>
                <TicketStatusLabel status={row.status} label={l[`statuses.${row.status}`] ?? ''} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {cursor && !failed && (
        <Button variant="secondary" onClick={() => load(cursor)}>
          {l['tickets.more']}
        </Button>
      )}
    </section>
  );
}
