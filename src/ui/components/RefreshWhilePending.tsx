'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

// Обновляет данные страницы, пока на ней есть то, что готовит фоновый процесс (HDA1, часть Ж, находка У4): сводка
// переписки, перевод сообщения. Компонент стоит только рядом с "готовится" и исчезает вместе с ним, поэтому опрос
// идёт, только пока ждать есть чего. Скрытая вкладка не опрашивает; после limit попыток опрос останавливается, текст
// "обновите страницу" остаётся запасным путём. Без скриптов ничего не делает.

export function RefreshWhilePending({ everyMs = 3000, limit = 40 }: { everyMs?: number; limit?: number }) {
  const router = useRouter();
  useEffect(() => {
    let left = limit;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      left -= 1;
      if (left < 0) window.clearInterval(id);
      else router.refresh();
    }, everyMs);
    return () => window.clearInterval(id);
  }, [router, everyMs, limit]);
  return null;
}
