'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { QUEUE_STREAM_URL, useLive } from '@/ui/realtime/live';

// Раздел "Чаты" обновляется сам (веха C3): по сигналу нового обращения и раз в 10 секунд (назначения, ответы, таймеры).
const REFRESH_MS = 10_000;

export function ChatsLive() {
  const router = useRouter();
  useLive(QUEUE_STREAM_URL, (signal) => {
    if (signal === 'created' || signal === 'resync' || signal === 'poll') router.refresh();
  });
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') router.refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [router]);
  return null;
}
