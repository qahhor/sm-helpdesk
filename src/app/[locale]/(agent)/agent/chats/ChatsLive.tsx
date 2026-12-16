'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { QUEUE_STREAM_URL, useLive } from '@/ui/realtime/live';
import { chatsStampAction } from './actions';

// Раздел "Чаты" обновляется сам (веха C3): по сигналу нового обращения сразу, а назначения, ответы и состояние
// сотрудников раз в 10 секунд по лёгкой отметке (HDT2, М20). Страница перечитывается, только если отметка изменилась;
// таймеры ожидания идут в браузере.
const POLL_MS = 10_000;

export function ChatsLive({ stamp }: { stamp: string }) {
  const router = useRouter();
  const last = useRef(stamp);
  useEffect(() => {
    last.current = stamp;
  }, [stamp]);
  useLive(QUEUE_STREAM_URL, (signal) => {
    if (signal === 'created' || signal === 'resync') router.refresh();
  });
  useEffect(() => {
    let busy = false;
    const id = window.setInterval(() => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      chatsStampAction()
        .then((next) => {
          if (next === last.current) return;
          last.current = next;
          router.refresh();
        })
        // Сбой опроса не ломает страницу: следующий опрос через 10 секунд.
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [router]);
  return null;
}
