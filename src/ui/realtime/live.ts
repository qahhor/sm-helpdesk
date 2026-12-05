'use client';

import { useEffect, useRef } from 'react';

// Поток событий в браузере (ТЗ 19.9; веха C0, план C0, решение 18). Один EventSource на адрес потока для всей страницы:
// подписчики (обновление страницы, присутствие) делят его. Скрытая вкладка поток закрывает и при возврате открывает
// заново с сигналом resync: предел три потока на пользователя расходуют только видимые вкладки. Нет соединения
// 10 секунд, сервер отказал пределом или поток закрылся: опрос раз в 5 секунд и попытка вернуть поток раз в 30 секунд.

export type LiveSignal = 'changed' | 'presence' | 'created' | 'resync' | 'poll';
type Handler = (signal: LiveSignal) => void;

const POLL_MS = 5_000;
const OPEN_WAIT_MS = 10_000;
const REOPEN_MS = 30_000;
const SIGNALS: readonly LiveSignal[] = ['changed', 'presence', 'created', 'resync'];

type Channel = {
  url: string;
  /** Время показа страницы: при первом открытии сервер сообщит, если обращение изменилось после него. */
  since: string | null;
  source: EventSource | null;
  handlers: Set<Handler>;
  poll: number | null;
  wait: number | null;
  reopen: number | null;
  onVisibility: () => void;
};
const channels = new Map<string, Channel>();

function emit(channel: Channel, signal: LiveSignal): void {
  for (const handler of channel.handlers) handler(signal);
}

const clear = (id: number | null, kind: 'timeout' | 'interval') => {
  if (id === null) return;
  if (kind === 'timeout') window.clearTimeout(id);
  else window.clearInterval(id);
};

function startPolling(channel: Channel): void {
  if (channel.poll === null)
    channel.poll = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') emit(channel, 'poll');
    }, POLL_MS);
  // Поток пробуется снова: после выкладки или перезапуска прокси вкладка не остаётся на опросе навсегда.
  if (channel.reopen === null)
    channel.reopen = window.setTimeout(() => {
      channel.reopen = null;
      if (document.visibilityState !== 'hidden' && channel.handlers.size > 0) open(channel);
    }, REOPEN_MS);
}

function stopPolling(channel: Channel): void {
  clear(channel.poll, 'interval');
  channel.poll = null;
}

function waitForOpen(channel: Channel): void {
  clear(channel.wait, 'timeout');
  channel.wait = window.setTimeout(() => {
    channel.wait = null;
    startPolling(channel);
  }, OPEN_WAIT_MS);
}

function close(channel: Channel): void {
  channel.source?.close();
  channel.source = null;
  clear(channel.wait, 'timeout');
  channel.wait = null;
}

function open(channel: Channel): void {
  close(channel);
  if (typeof EventSource === 'undefined') return startPolling(channel);
  const source = new EventSource(channel.since ? `${channel.url}&since=${encodeURIComponent(channel.since)}` : channel.url);
  channel.since = null;
  channel.source = source;
  waitForOpen(channel);
  source.addEventListener('open', () => {
    clear(channel.wait, 'timeout');
    channel.wait = null;
    clear(channel.reopen, 'timeout');
    channel.reopen = null;
    stopPolling(channel);
  });
  for (const signal of SIGNALS) source.addEventListener(signal, () => emit(channel, signal));
  source.addEventListener('limit', () => {
    close(channel);
    startPolling(channel);
  });
  source.addEventListener('error', () => {
    if (source.readyState === EventSource.CLOSED) {
      close(channel);
      startPolling(channel);
    } else if (channel.wait === null) waitForOpen(channel);
  });
}

export function subscribeLive(url: string, handler: Handler, since: string | null = null): () => void {
  let channel = channels.get(url);
  if (!channel) {
    const created: Channel = {
      url,
      since,
      source: null,
      handlers: new Set(),
      poll: null,
      wait: null,
      reopen: null,
      onVisibility: () => {
        if (document.visibilityState === 'hidden') {
          close(created);
          stopPolling(created);
          clear(created.reopen, 'timeout');
          created.reopen = null;
        } else if (!created.source) {
          open(created);
          // За время скрытия события не приходили: страница перечитывается один раз.
          emit(created, 'resync');
        }
      },
    };
    channel = created;
    channels.set(url, channel);
    document.addEventListener('visibilitychange', channel.onVisibility);
    if (document.visibilityState !== 'hidden') open(channel);
  }
  channel.handlers.add(handler);
  const own = channel;
  return () => {
    own.handlers.delete(handler);
    if (own.handlers.size > 0) return;
    close(own);
    stopPolling(own);
    clear(own.reopen, 'timeout');
    document.removeEventListener('visibilitychange', own.onVisibility);
    channels.delete(url);
  };
}

/** Подписка компонента. Обработчик берётся последний, переподписки на каждый показ нет. */
export function useLive(url: string | null, handler: Handler, since: string | null = null): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    if (!url) return;
    return subscribeLive(url, (signal) => latest.current(signal), since);
    // since нужен только при первом открытии: смена времени показа поток не переоткрывает.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
}

export { QUEUE_STREAM_URL, ticketStreamUrl } from './urls';

/**
 * На странице есть ввод, который обновление страницы перебьёт: поле ответа с текстом, выбранный не по умолчанию канал,
 * режим заметки или приложенный файл.
 */
export const LIVE_DIRTY_SELECTOR = '[data-live-dirty], [data-live-scope] input[name="attachmentIds"]';

/** Перед перечитыванием по кнопке "Показать": поле ответа сохраняет черновик и кладёт обещание в detail.wait. */
export const LIVE_BEFORE_REFRESH = 'hub:live-before-refresh';
export type BeforeRefreshDetail = { wait: Promise<unknown>[] };
