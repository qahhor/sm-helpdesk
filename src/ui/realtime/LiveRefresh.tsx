'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { LIVE_DIRTY_SELECTOR, type LiveSignal, useLive } from './live';

// Обновление страницы по сигналу потока (веха C0, решение 18): новое сообщение, смена статуса, доставка в канал.
// Пока человек пишет (поле с текстом отмечено data-live-dirty), страница не перечитывается сама: появляется плашка
// "Есть новое" с кнопкой. Сигналы подряд сливаются в одно обновление.

const DEBOUNCE_MS = 300;

export type LiveRefreshLabels = { fresh: string; refresh: string };

export function LiveRefresh({ url, labels }: { url: string; labels: LiveRefreshLabels }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const refresh = useCallback(() => {
    setPending(false);
    router.refresh();
  }, [router]);
  useLive(url, (signal: LiveSignal) => {
    if (signal === 'presence' || signal === 'created') return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (document.querySelector(LIVE_DIRTY_SELECTOR)) setPending(true);
      else refresh();
    }, DEBOUNCE_MS);
  });
  if (!pending) return null;
  return (
    <div data-live-pending="">
      <Alert tone="info">
        <span className="flex flex-wrap items-center gap-3">
          {labels.fresh}
          <Button type="button" variant="secondary" size="small" onClick={refresh}>
            {labels.refresh}
          </Button>
        </span>
      </Alert>
    </div>
  );
}
