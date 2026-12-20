'use client';

import { createContext, lazy, type ReactNode, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatCalendar } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import type { ChatView } from '@/modules/hdt/api/chat';
import { useLive } from '@/ui/realtime/live';
import { ticketStreamUrl } from '@/ui/realtime/urls';
import type { WaitGameLabels } from './wait-game/labels';
import type { GameMessage } from './wait-game/offer';

// У обычного обращения нет места для игры. Загружаем предложение только после появления поля живого чата.
const WaitGame = lazy(() => import('./wait-game/WaitGame').then((mod) => ({ default: mod.WaitGame })));

// Полоса онлайн-чата над перепиской (веха C3, ТЗ 19.9, 19.14, CH-39, CH-41; план C3, решения 6, 9 и 11): кто сейчас
// отвечает (AI-помощник, сотрудник на линии) или срок ответа, и "Поддержка Smartup печатает" без имени сотрудника.
// Общая для портала и виджета: запрос и заголовки потока задаёт страница (у виджета токен только в заголовке).
// Состояние приходит лёгким запросом без сообщений (?state=1); сбой сети прежнее состояние не стирает.

// Мини-игра при ожидании ответа (план GAME1, решение 0460): тексты передаёт страница; без них игра не предлагается.
export type ChatBarLabels = { aiWithStaff: string; aiDue: string; waitingStaff: string; staffInChat: string; staffDue: string; async: string; typing: string; game?: WaitGameLabels };
type Request = (path: string, init?: RequestInit) => Promise<Response>;

/** Сколько миллисекунд показывать "печатает" после сигнала: сотрудник шлёт отметку раз в 10 секунд. */
const TYPING_SHOW_MS = 12_000;

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');

type Loaded = { ok: true; ticket: ChatView['ticket'] } | { ok: false };

// Одна подписка на чат. Статус остаётся над историей, а игра открывается у поля ответа,
// вне формы отправки. В кабинете между ними находятся серверные компоненты переписки.
type GameChat = { gameMessages: readonly GameMessage[]; replyFieldId: string };
type Slot = GameChat & { target: HTMLDivElement | null; attach: (node: HTMLDivElement | null) => void };
const GameSlot = createContext<Slot | null>(null);

export function ChatGameLayout({ children, gameMessages, replyFieldId }: GameChat & { children: ReactNode }) {
  const [target, attach] = useState<HTMLDivElement | null>(null);
  const slot = useMemo(() => ({ target, attach, gameMessages, replyFieldId }), [target, gameMessages, replyFieldId]);
  return <GameSlot value={slot}>{children}</GameSlot>;
}

export function ChatGameSlot() {
  const slot = useContext(GameSlot);
  return <div className="contents" ref={slot?.attach} />;
}

export function ChatBar({
  number,
  labels,
  locale,
  timeZone,
  request,
  headers = null,
}: {
  number: number;
  labels: ChatBarLabels;
  locale: Locale;
  timeZone: string;
  request: Request;
  headers?: (() => Record<string, string>) | null;
}) {
  const gameSlot = useContext(GameSlot);
  const [state, setState] = useState<ChatView['ticket']>(null);
  const [typing, setTyping] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const fetchState = useCallback(
    (): Promise<Loaded> =>
      request('/api/chat/messages?state=1', { cache: 'no-store' })
        .then(async (response): Promise<Loaded> => (response.ok ? { ok: true, ticket: ((await response.json()) as ChatView).ticket } : { ok: false }))
        .catch((): Loaded => ({ ok: false })),
    [request],
  );
  // Чат этой страницы или ничего; при сбое запроса остаётся прежнее состояние (полоса не мигает на плохой сети).
  const apply = useCallback((loaded: Loaded) => {
    if (loaded.ok) setState(loaded.ticket && loaded.ticket.number === number ? loaded.ticket : null);
  }, [number]);
  const load = useCallback(() => {
    void fetchState().then(apply);
  }, [fetchState, apply]);
  useEffect(() => {
    let alive = true;
    void fetchState().then((loaded) => alive && apply(loaded));
    return () => {
      alive = false;
      window.clearTimeout(timer.current);
    };
  }, [fetchState, apply]);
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
  // Срок с днём ("завтра, 09:15"): в нерабочее время это обычно следующий день.
  const when = state?.dueOn ? formatCalendar(new Date(state.dueOn), locale, new Date(), timeZone) : null;
  const text = !state
    ? null
    : state.mode === 'async'
      ? labels.async
      : state.assigned
        ? labels.staffInChat
        : state.aiAnswering
          ? state.staffOnline
            ? labels.aiWithStaff
            : when
              ? fill(labels.aiDue, { time: when })
              : null
          : state.staffOnline
            ? labels.waitingStaff
            : when && !state.responded
              ? fill(labels.staffDue, { time: when })
              : null;
  // Контейнер и живые области смонтированы всегда: программа экранного доступа объявляет и первое состояние.
  return (
    <>
      <div className={state ? 'flex flex-col gap-1 rounded-card border border-border bg-card-soft px-3 py-2 text-sm text-secondary-foreground' : 'sr-only'} data-chat-mode={state?.mode ?? 'none'}>
        <p role="status" aria-live="polite">
          {text ?? ''}
        </p>
        <p aria-live="polite" className={typing ? 'text-foreground' : 'sr-only'}>
          {typing ? labels.typing : ''}
        </p>
      </div>
      {labels.game && gameSlot?.target && createPortal(
        <Suspense fallback={null}>
          <WaitGame key={number} state={state} labels={labels.game} locale={locale} timeZone={timeZone} gameMessages={gameSlot.gameMessages} replyFieldId={gameSlot.replyFieldId} />
        </Suspense>,
        gameSlot.target,
      )}
    </>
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
