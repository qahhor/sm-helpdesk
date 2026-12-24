'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { QUEUE_STREAM_URL, useLive } from '@/ui/realtime/live';
import { refreshInboxAction } from './actions';
import type { InboxData } from './load';

// Опрос не перечитывает всю страницу обращения и не перебивает отправку ответа. При переходе к другому
// чату отложенный ответ старого запроса не должен затереть более свежую доску с сервера.
export function useInbox(initial: InboxData, query: string, composing: boolean) {
  const [update, setUpdate] = useState<{ source: InboxData; data: InboxData }>();
  const board = update?.source === initial ? update.data : initial;
  const busy = useRef(false);
  const sequence = useRef(0);
  const [stale, setStale] = useState(false);
  const apply = useCallback((data: InboxData) => {
    setUpdate((prev) => prev?.source === initial && prev.data.now > data.now ? prev : { source: initial, data });
    setStale(false);
  }, [initial]);
  const refresh = useCallback(async () => {
    if (busy.current || document.visibilityState === 'hidden') return;
    busy.current = true;
    try {
      const id = sequence.current;
      const data = await refreshInboxAction(board.stamp,board.query);
      if (id !== sequence.current) return;
      if (data) apply(data);
      else setStale(false);
    } catch {
      setStale(true);
    } finally {
      busy.current = false;
    }
  }, [apply, board.stamp,board.query]);
  const lookup = !composing && query !== board.query && (board.limited || !!board.query);
  useEffect(() => {
    if (!lookup) return;
    const id = ++sequence.current;
    const invalidate = () => { sequence.current++; };
    const timer = setTimeout(async () => {
      try {
        const data = await refreshInboxAction('',query);
        if (id === sequence.current && data) apply(data);
      } catch {
        if (id === sequence.current) setStale(true);
      }
    },250);
    return () => { clearTimeout(timer); invalidate(); };
  },[apply,lookup,query]);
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
  return { board, stale, refresh, apply, lookup };
}
