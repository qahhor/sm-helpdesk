'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { QUEUE_STREAM_URL, useLive } from '@/ui/realtime/live';
import { refreshInboxAction } from './actions';
import type { InboxData } from './load';

// Опрос не перечитывает всю страницу обращения и не перебивает отправку ответа. При переходе к другому
// чату отложенный ответ старого запроса не должен затереть более свежую доску с сервера.
export function useInbox(initial: InboxData) {
  const [update, setUpdate] = useState<{ source: InboxData; data: InboxData }>();
  const board = update?.source === initial ? update.data : initial;
  const busy = useRef(false);
  const [stale, setStale] = useState(false);
  const apply = useCallback((data: InboxData) => {
    setUpdate((prev) => prev?.source === initial && prev.data.now > data.now ? prev : { source: initial, data });
    setStale(false);
  }, [initial]);
  const refresh = useCallback(async () => {
    if (busy.current || document.visibilityState === 'hidden') return;
    busy.current = true;
    try {
      const data = await refreshInboxAction(board.stamp);
      if (data) apply(data);
      else setStale(false);
    } catch {
      setStale(true);
    } finally {
      busy.current = false;
    }
  }, [apply, board.stamp]);
  useLive(QUEUE_STREAM_URL, (signal) => {
    if (signal === 'created' || signal === 'resync') void refresh();
  });
  useEffect(() => {
    const id = window.setInterval(refresh, 10_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refresh]);
  return { board, stale, refresh, apply };
}
