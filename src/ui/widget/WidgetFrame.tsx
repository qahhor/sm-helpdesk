'use client';

import { X } from 'lucide-react';
import { createContext, useCallback, useEffect, useState, type ReactNode } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { useWidget, type WidgetStatus, type WidgetTab } from './session';

// Рамка панели виджета (экран "Панель виджета внутри Smartup", ТЗ 8.3; UX-S-09): заголовок, кнопка закрытия,
// вкладки "Сообщить" и "Мои обращения" (FR-WG-06) и состояния без токена: ожидание, "Нет связи" (8.13), отказ.
// Зона клиента: крупнее текст и цель нажатия не меньше 44 px, как в кабинете на телефоне.

const STATUS_TEXT: Record<Exclude<WidgetStatus, 'ready'>, string> = {
  waiting: 'panel.waiting',
  offline: 'panel.offline',
  refused: 'panel.refused',
  denied: 'panel.denied',
  expired: 'panel.expired',
  unavailable: 'panel.unavailable',
};

const TABS: { id: WidgetTab; label: string }[] = [
  // Порядок по макету 19.14: Справка, Чат, Сообщить, Новое; "Мои обращения" последней (C3).
  { id: 'help', label: 'panel.tabHelp' },
  { id: 'chat', label: 'panel.tabChat' },
  { id: 'report', label: 'panel.tabReport' },
  { id: 'whatsNew', label: 'release.title' },
  { id: 'tickets', label: 'panel.tabTickets' },
];

export const ReleaseCountContext = createContext<(count: number) => void>(() => {});

export function WidgetFrame({ active, children }: { active: WidgetTab; children: ReactNode }) {
  const w = useWidget();
  const [unread, setUnread] = useState(0);
  const { request, reportUnread, status } = w;
  const updateCount = useCallback((count: number) => {
    setUnread(count);
    reportUnread?.(count);
  }, [reportUnread]);
  useEffect(() => {
    let current = true;
    if (status === 'ready' && active !== 'whatsNew') {
      void request('/api/embed/whats-new?count=1').then(async (response) => {
        if (!response.ok) return;
        const { unread } = await response.json();
        if (current && Number.isSafeInteger(unread) && unread >= 0) updateCount(unread);
      }).catch(() => {});
    }
    return () => { current = false; };
  }, [status, active, request, updateCount]);
  const l = w.labels;
  return (
    <div data-zone="client" className="flex min-h-dvh flex-col bg-background text-foreground" data-widget-status={w.status}>
      <header className="flex items-center justify-between gap-2 border-b border-border bg-card px-4 py-2">
        <p className="font-semibold">{l['panel.title']}</p>
        {w.close && (
          <Button variant="ghost" size="small" className="min-w-control" aria-label={l['panel.close']} onClick={w.close}>
            <X className="size-5" aria-hidden />
          </Button>
        )}
      </header>
      {w.status === 'ready' ? (
        <>
          <nav aria-label={l['panel.tabs']} className="flex flex-wrap border-b border-border bg-card">
            {/* Вкладка "Чат" только организации, которой чат включён (решение 0304). */}
            {TABS.filter(({ id }) => id !== 'chat' || w.chatEnabled).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={w.nav[id]}
                aria-current={active === id ? 'page' : undefined}
                className={cn('min-h-control flex-1 border-b-2 px-2 py-1 font-medium', active === id ? 'border-primary text-foreground' : 'border-transparent text-secondary-foreground hover:text-foreground')}
              >
                {l[label]}{id === 'whatsNew' && unread > 0 && <> ({unread})</>}
              </button>
            ))}
          </nav>
          <main className="flex flex-1 flex-col gap-4 p-4"><ReleaseCountContext.Provider value={updateCount}>{children}</ReleaseCountContext.Provider></main>
        </>
      ) : (
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center" role="status">
          {w.status !== 'waiting' && <TezMark size={64} />}
          <p className="max-w-prose text-secondary-foreground">{l[STATUS_TEXT[w.status]]}</p>
        </main>
      )}
    </div>
  );
}
