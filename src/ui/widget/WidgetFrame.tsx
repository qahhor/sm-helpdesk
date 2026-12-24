'use client';

import { X } from 'lucide-react';
import { createContext, useCallback, useEffect, useState, type ReactNode } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { useWidget, type WidgetStatus, type WidgetTab } from './session';

// Рамка панели виджета (экран "Панель виджета внутри Smartup", ТЗ 8.3; UX-S-09): заголовок, кнопка закрытия,
// вкладки (FR-WG-06; "Сообщить" кнопкой на главной, решение 0523) и состояния без токена: ожидание, "Нет связи" (8.13), отказ.
// Зона клиента: крупнее текст и цель нажатия не меньше 44 px, как в кабинете на телефоне.

const STATUS_TEXT: Record<Exclude<WidgetStatus, 'ready'>, string> = {
  waiting: 'panel.waiting',
  offline: 'panel.offline',
  refused: 'panel.refused',
  denied: 'panel.denied',
  expired: 'panel.expired',
  unavailable: 'panel.unavailable',
};

const TABS: { id: WidgetTab; label: string; icon: string }[] = [
  // Порядок по макету 19.14: Справка, Чат, Новое; "Мои обращения" последней (C3). Значки над подписью по холсту
  // (страница 3, метка В1; план U2, шаг U2-7б): классы widget-icon-* в globals.css, а не пути в скрипте (бюджет 170 КБ,
  // ТЗ 8.9). Справка стала главной, а "Сообщить" ушла с полосы кнопкой на главную (план GAP1, CR-3; решение 0523,
  // выбор владельца 14.12): форма открывается с главной, из уведомления об ошибке и из меню Smartup Web.
  { id: 'help', label: 'panel.tabHome', icon: 'home' },
  { id: 'chat', label: 'panel.tabChat', icon: 'chat' },
  { id: 'whatsNew', label: 'release.title', icon: 'whatsNew' },
  { id: 'tickets', label: 'panel.tabTickets', icon: 'tickets' },
];

export const ReleaseCountContext = createContext<(count: number) => void>(() => {});

export function WidgetFrame({ active, children }: { active: WidgetTab; children: ReactNode }) {
  const w = useWidget();
  const [unread, setUnread] = useState(0);
  const { request, reportUnread, status, renewing } = w;
  const updateCount = useCallback((count: number) => {
    setUnread(count);
    reportUnread?.(count);
  }, [reportUnread]);
  useEffect(() => {
    let current = true;
    if (status === 'ready' && !renewing && active !== 'whatsNew') {
      void request('/api/embed/whats-new?count=1').then(async (response) => {
        if (!response.ok) return;
        const { unread } = await response.json();
        if (current && Number.isSafeInteger(unread) && unread >= 0) updateCount(unread);
      }).catch(() => {});
    }
    return () => { current = false; };
  }, [status, renewing, active, request, updateCount]);
  const l = w.labels;
  return (
    <div data-zone="client" className="flex min-h-dvh flex-col bg-background text-foreground" data-widget-status={w.status}>
      {/* Шапка по холсту (метка В1; план U2, шаг U2-7а): Тез в круге подложки и название панели. */}
      <header className="flex min-h-header items-center gap-3 border-b border-border bg-card py-1 ps-4 pe-2">
        <span className="flex shrink-0 rounded-chip bg-selected">
          <TezMark size={24} />
        </span>
        <p className="flex-1 text-lg font-semibold">{l['panel.title']}</p>
        {w.close && (
          <Button variant="ghost" size="small" className="min-w-control" aria-label={l['panel.close']} onClick={w.close}>
            <X className="size-5" aria-hidden />
          </Button>
        )}
      </header>
      {w.status === 'ready' ? (
        <>
          <nav aria-label={l['panel.tabs']} className="flex border-b border-border bg-card px-1 pt-2">
            {/* Вкладка "Чат" только организации, которой чат включён (решение 0304). */}
            {TABS.filter(({ id }) => id !== 'chat' || w.chatEnabled).map(({ id, label, icon }) => (
              <button
                key={id}
                type="button"
                onClick={w.nav[id]}
                aria-current={active === id ? 'page' : undefined}
                className={cn(
                  'flex min-h-control min-w-0 flex-1 flex-col items-center gap-1 border-b-2 py-1.5 text-xs leading-tight font-semibold',
                  active === id ? 'border-primary text-link' : 'border-transparent text-secondary-foreground hover:text-foreground',
                )}
              >
                <span className={`widget-icon widget-icon-${icon} size-5`} aria-hidden />
                <span className="wrap-anywhere">
                  {l[label]}
                  {id === 'whatsNew' && unread > 0 && <> ({unread})</>}
                </span>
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
