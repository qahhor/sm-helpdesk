'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { createPendingPoller } from './pending-poller';

// Запасное обновление страницы, пока на ней есть то, что готовит фоновый процесс (HDA1, часть Ж, находка У4): сводка
// переписки, перевод сообщения. Основной путь - сигнал потока обращения о готовности (HDA2, М3, решение 0568), этот
// компонент только страхует: один таймер на страницу на все ждущие элементы, паузы 2-4-8 секунд, не больше LIMIT
// обновлений; текст "обновите страницу" остаётся запасным путём. Без скриптов ничего не делает.

const LIMIT = 20;

let shared: { poller: ReturnType<typeof createPendingPoller>; refresh: { current: () => void } } | null = null;

function pagePoller(refresh: () => void) {
  if (!shared) {
    const holder = { current: refresh };
    shared = {
      refresh: holder,
      poller: createPendingPoller({
        refresh: () => holder.current(),
        hidden: () => document.visibilityState === 'hidden',
        timers: { setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (id) => window.clearTimeout(id) },
        limit: LIMIT,
      }),
    };
  }
  shared.refresh.current = refresh;
  return shared.poller;
}

export function RefreshWhilePending() {
  const router = useRouter();
  useEffect(() => pagePoller(() => router.refresh()).acquire(), [router]);
  return null;
}
