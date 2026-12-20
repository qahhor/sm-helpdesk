'use client';

import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, usePathname } from '@/i18n/navigation';
import { SETTLE_MS, workspaceGet } from '@/ui/agent/workspace-requests';
import { ICON_TRIGGER } from '@/ui/menu-trigger';
import { bellText } from './bell-text';
import { NOTICES_READ_EVENT } from './notices-read';

/**
 * Колокольчик в шапке (FR-NT-03, решение 5 вехи M4): счётчик непрочитанных уведомлений, ссылка на список.
 * Начальное число приходит с сервера из проверенной сессии. Раскладка при переходе между страницами
 * не перерисовывается, поэтому на каждом переходе число запрашивается заново: в кабинете клиента серверным
 * действием, в рабочем месте обычным запросом к адресу (refresh строкой: ответ { count }), чтобы чтение счётчика
 * не стояло в очереди действий сотрудника (план IMP2, решение 3).
 */
export function NotificationBell({
  href,
  initialCount,
  labels,
  refresh,
}: {
  href: string;
  initialCount: number;
  /** Подпись для экранного диктора по числу непрочитанных: готовые строки с сервера. */
  labels: { none: string; some: string };
  refresh: (() => Promise<number>) | string;
}) {
  const pathname = usePathname();
  const previousPath = useRef(pathname);
  const [count, setCount] = useState(initialCount);
  useEffect(() => {
    let active = true;
    const load = () =>
      (typeof refresh === 'string' ? workspaceGet<{ count: number }>(refresh).then((body) => body.count) : refresh())
        .then((value) => {
          if (active) setCount(value);
        })
        .catch(() => {});
    // Запрос по адресу (рабочее место) после паузы открытия страницы: не делит сервер с первым действием сотрудника.
    let timer: number | undefined;
    if (typeof refresh === 'string') timer = window.setTimeout(load, SETTLE_MS);
    // В кабинете при первом показе уже есть число из раскладки. При переходах раскладка сохраняется.
    else if (previousPath.current !== pathname) void load();
    previousPath.current = pathname;
    // Открытое обращение сняло отметки со своих уведомлений (план HDN1, часть Б): число запрашивается сразу.
    window.addEventListener(NOTICES_READ_EVENT, load);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener(NOTICES_READ_EVENT, load);
    };
  }, [pathname, refresh]);
  const { label, badge } = bellText(count, labels);
  return (
    <Link href={href} prefetch={false} aria-label={label} title={label} data-unread={count} className={`${ICON_TRIGGER} relative`}>
      <Bell className="size-5" aria-hidden />
      {/* Smartup Web 11.11.2026 (план U2, шаг U2-1): точка вместо числа; число в подписи и в самом списке уведомлений */}
      {badge && <span aria-hidden data-dot="" className="absolute end-2 top-2 size-badge-dot rounded-chip bg-badge ring-2 ring-header" />}
    </Link>
  );
}
