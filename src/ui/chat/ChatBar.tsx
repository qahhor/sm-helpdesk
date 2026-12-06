'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import type { ChatView } from '@/modules/hdt/api/chat';
import { useLive } from '@/ui/realtime/live';
import { ticketStreamUrl } from '@/ui/realtime/urls';

// Полоса онлайн-чата над перепиской (веха C3, ТЗ 19.9, 19.14, CH-39, CH-41; план C3, решения 6, 9 и 11): кто сейчас
// отвечает (AI-помощник, сотрудник на линии) или срок ответа, и "Поддержка Smartup печатает" без имени сотрудника.
// Общая для портала и виджета: запрос и заголовки потока задаёт страница (у виджета токен только в заголовке).

export type ChatBarLabels = { aiWithStaff: string; aiDue: string; waitingStaff: string; staffInChat: string; staffDue: string; async: string; typing: string };
type Request = (path: string, init?: RequestInit) => Promise<Response>;

/** Сколько миллисекунд показывать "печатает" после сигнала: сотрудник шлёт отметку раз в 10 секунд. */
const TYPING_SHOW_MS = 12_000;

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');

export function ChatBar({ number, labels, locale, timeZone, request, headers = null }: { number: number; labels: ChatBarLabels; locale: Locale; timeZone: string; request: Request; headers?: Record<string, string> | null }) {
  const [state, setState] = useState<ChatView['ticket']>(null);
  const [typing, setTyping] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const fetchState = useCallback(
    () =>
      request('/api/chat/messages', { cache: 'no-store' })
        .then(async (response) => (response.ok ? ((await response.json()) as ChatView) : null))
        .catch(() => null)
        .then((view) => (view?.ticket && view.ticket.number === number ? view.ticket : null)),
    [request, number],
  );
  const load = useCallback(() => {
    void fetchState().then(setState);
  }, [fetchState]);
  useEffect(() => {
    let alive = true;
    void fetchState().then((next) => alive && setState(next));
    return () => {
      alive = false;
      window.clearTimeout(timer.current);
    };
  }, [fetchState]);
  useLive(
    ticketStreamUrl(number),
    (signal) => {
      if (signal === 'typing') {
        setTyping(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setTyping(false), TYPING_SHOW_MS);
        return;
      }
      if (signal === 'changed') setTyping(false);
      if (signal !== 'presence' && signal !== 'created') load();
    },
    null,
    headers,
  );
  if (!state) return null;
  const time = state.dueOn ? formatTime(new Date(state.dueOn), locale, timeZone) : null;
  const text =
    state.mode === 'async'
      ? labels.async
      : state.assigned
        ? labels.staffInChat
        : state.aiAnswering
          ? state.staffOnline
            ? labels.aiWithStaff
            : time
              ? fill(labels.aiDue, { time })
              : null
          : state.staffOnline
            ? labels.waitingStaff
            : time && !state.responded
              ? fill(labels.staffDue, { time })
              : null;
  return (
    <div className="flex flex-col gap-1 rounded-card border border-border bg-card-soft px-3 py-2 text-sm text-secondary-foreground" data-chat-mode={state.mode}>
      {text && (
        <p role="status" aria-live="polite">
          {text}
        </p>
      )}
      <p aria-live="polite" className={typing ? 'text-foreground' : 'sr-only'}>
        {typing ? labels.typing : ''}
      </p>
    </div>
  );
}

/** "Клиент печатает": не чаще раза в 3 секунды, сбой сигнала не мешает вводу. */
export function useChatTyping(request: Request, enabled: boolean): () => void {
  const last = useRef(0);
  return useCallback(() => {
    if (!enabled || Date.now() - last.current < 3_000) return;
    last.current = Date.now();
    void request('/api/chat/typing', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined);
  }, [request, enabled]);
}
