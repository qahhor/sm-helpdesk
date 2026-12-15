'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { formatTicketRef } from '@/lib/ticket-ref';
import { AnnouncementBanner, DismissIcon } from '@/ui/components/AnnouncementBanner';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { useHelpResource } from './help-resource';
import { fill, useWidget } from './session';
import { PageTitle } from '@/ui/components/typography';
import { EmptyState } from '@/ui/components/EmptyState';
import { YourTurn } from './YourTurn';

const HelpReader = lazy(() => import('./HelpReader').then((m) => ({ default: m.HelpReader })));

// Главная виджета (план GAP1, CR-3; решение 0523): вкладка "Справка" стала главной. Сверху сбой или работы, карточка
// открытого обращения, две кнопки "Написать в чат" и "Сообщить об ошибке" (вкладки "Сообщить" больше нет, решение
// владельца 14.12) и поиск по справке; ниже прежняя подборка по экрану. Всё на этой же странице: бюджет 170 КБ.

const GROUPS = ['search', 'screen', 'module', 'popular'] as const;
/** Пауза ввода перед поиском, мс. */
const SEARCH_DELAY = 300;
type HelpItem = { number: number; title: string; summary: string | null; locale: string; group: (typeof GROUPS)[number] };

type Announcement = { id: string; kind: 'maintenance' | 'outage' | 'news'; title: string; body: string };
type TicketRow = { number: number; title: string; status: string; modifiedOn: string };

/** Сбой и плановые работы (FR-ANN-02) и открытое обращение пользователя: свои запросы, сбой не мешает справке. */
function HomeStatus() {
  const w = useWidget();
  const l = w.labels;
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [open, setOpen] = useState<TicketRow | null>(null);
  useEffect(() => {
    let live = true;
    w.request(`/api/embed/announcements?locale=${w.locale}`)
      .then(async (response) => (response.ok ? ((await response.json()) as { items: Announcement[] }).items : []))
      .catch(() => [])
      .then((list) => live && setAnnouncements(list.filter((a) => a.kind !== 'news')));
    w.request('/api/embed/tickets')
      .then(async (response) => (response.ok ? ((await response.json()) as { items: TicketRow[] }).items : []))
      .catch(() => [])
      .then((rows) => {
        // Последнее изменённое незакрытое; ждущее ответа клиента важнее.
        const active = rows.filter((row) => row.status !== 'closed').sort((a, b) => Number(b.status === 'waiting_customer') - Number(a.status === 'waiting_customer') || b.modifiedOn.localeCompare(a.modifiedOn));
        if (live) setOpen(active[0] ?? null);
      });
    return () => {
      live = false;
    };
    // Состояние читается один раз при открытии главной.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const dismiss = (id: string) => {
    setAnnouncements((list) => list.filter((a) => a.id !== id));
    void w.request('/api/embed/announcements', { body: { announcementId: id } }).catch(() => undefined);
  };
  return (
    <>
      {announcements.length > 0 && (
        <div className="flex flex-col gap-2" data-testid="widget-home-status">
          {announcements.map((a) => (
            <AnnouncementBanner
              key={a.id}
              kind={a.kind}
              kindLabel={l[`announcements.kinds.${a.kind}`] ?? ''}
              title={a.title}
              body={a.body}
              dismiss={
                <Button variant="ghost" size="icon" aria-label={fill(l['announcements.dismiss'] ?? '', { title: a.title })} onClick={() => dismiss(a.id)}>
                  <DismissIcon />
                </Button>
              }
            />
          ))}
        </div>
      )}
      {open && (
        <section aria-labelledby="home-open" className="flex flex-col gap-2">
          <h2 id="home-open" className="font-semibold">{l['help.openTicket']}</h2>
          <button
            type="button"
            data-home-ticket={open.number}
            onClick={() => w.nav.ticket(open.number)}
            className="flex w-full flex-col items-start gap-1.5 rounded-card border border-border bg-card p-3 text-start hover:bg-card-soft"
          >
            <span className="flex w-full flex-wrap items-center gap-x-2 text-sm">
              <span className="font-semibold text-link">{formatTicketRef(open.number)}</span>
              {open.status === 'waiting_customer' && <YourTurn label={l['page.turn.client'] ?? ''} />}
            </span>
            <span className="font-semibold break-words">{open.title}</span>
            <TicketStatusLabel status={open.status} label={l[`statuses.${open.status}`] ?? ''} />
          </button>
        </section>
      )}
    </>
  );
}

function HelpContent({ path, searchPath }: { path: string; searchPath: (q: string) => string }) {
  const { labels: l, nav, chatEnabled } = useWidget();
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearched(query.trim()), SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [query]);
  const searching = searched.length >= 2;
  const list = useHelpResource<{ items: HelpItem[] }>(searching ? searchPath(searched) : path);
  const [history, setHistory] = useState<number[]>([]);
  const selected = history.at(-1);
  const restoreFocus = useRef<number | null>(null);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {selected !== undefined ? (
        <Suspense fallback={<p role="status">{l['help.loading']}</p>}>
          <HelpReader key={selected} number={selected} nested={history.length > 1} openArticle={(target) => {
            if (target !== selected) setHistory((current) => [...current, target]);
          }} back={() => {
            if (history.length === 1) restoreFocus.current = selected;
            setHistory((current) => current.slice(0, -1));
          }} />
        </Suspense>
      ) : (
        <>
          <PageTitle>{l['help.home']}</PageTitle>
          <HomeStatus />
          <div className="flex flex-col gap-2">
            {chatEnabled && <Button onClick={nav.chat}>{l['help.write']}</Button>}
            <Button variant={chatEnabled ? 'secondary' : 'primary'} onClick={nav.report}>{l['help.reportError']}</Button>
          </div>
          <div role="search" className="flex flex-col gap-1">
            <Label htmlFor="widget-help-search">{l['help.searchLabel']}</Label>
            <Input id="widget-help-search" type="search" value={query} maxLength={200} autoComplete="off" onChange={(event) => setQuery(event.target.value)} />
          </div>
          {list === undefined && <p role="status">{l[searching ? 'help.searching' : 'help.loading']}</p>}
          {list === null && <p role="alert">{l['help.listUnavailable']}</p>}
          {/* Пустой список и пустой поиск с Тезом, как в справке (ТЗ 8.13; HDK1 Д4). */}
          {list?.items.length === 0 && (
            <div role={searching ? 'status' : undefined}>
              <EmptyState withTez tezPose="krylyaSlozheny" kind={searching ? 'no-results' : 'empty'} text={l[searching ? 'help.searchEmpty' : 'help.empty'] ?? ''} />
            </div>
          )}
          {GROUPS.map((group) => {
            const items = list?.items.filter((item) => item.group === group);
            if (!items?.length) return null;
            return (
              <section key={group} aria-labelledby={`help-${group}`} className="flex flex-col gap-2">
                <h2 id={`help-${group}`} className="font-semibold">{l[`help.${group}`]}</h2>
                <ul className="flex flex-col gap-2">
                  {items.map((item) => (
                    <li key={item.number}>
                      <button
                        type="button"
                        lang={item.locale}
                        ref={(el) => {
                          if (el && restoreFocus.current === item.number) {
                            restoreFocus.current = null;
                            el.focus();
                          }
                        }}
                        onClick={() => setHistory([item.number])}
                        className="flex min-h-control w-full flex-col items-start gap-1 rounded-card border border-border bg-card p-3 text-start break-words hover:bg-card-soft"
                      >
                        <span className="font-medium">{item.title}</span>
                        {item.summary && <span className="text-sm text-secondary-foreground">{item.summary}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
      {/* Под статьёй "Не помогло": на главной та же кнопка стоит сверху. */}
      {selected !== undefined && <Button variant="secondary" onClick={nav.report}>{l['help.report']}</Button>}
    </div>
  );
}

export function HelpView() {
  const { hints, locale } = useWidget();
  const query = new URLSearchParams({ locale });
  if (hints.module) query.set('module', hints.module);
  if (hints.form) query.set('form', hints.form);
  const path = `/api/embed/help?${query}`;
  return <HelpContent key={path} path={path} searchPath={(q) => `/api/embed/help?${new URLSearchParams({ locale, q })}`} />;
}
