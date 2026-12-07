'use client';

import { useEffect, useRef } from 'react';
import { checkChangedSince } from './poll-check';

// Поток событий в браузере (ТЗ 19.9; веха C0, план C0, решение 18). Один EventSource на адрес потока для всей страницы:
// подписчики (обновление страницы, присутствие) делят его. Скрытая вкладка поток закрывает и при возврате открывает
// заново с сигналом resync: предел три потока на пользователя расходуют только видимые вкладки. Нет соединения
// 10 секунд, сервер отказал пределом или поток закрылся: опрос раз в 5 секунд и попытка вернуть поток раз в 30 секунд.

export type LiveSignal = 'changed' | 'presence' | 'created' | 'resync' | 'poll' | 'typing' | 'call';
type Handler = (signal: LiveSignal) => void;

const POLL_MS = 5_000;
const OPEN_WAIT_MS = 10_000;
const REOPEN_MS = 30_000;
const SIGNALS: readonly LiveSignal[] = ['changed', 'presence', 'created', 'resync', 'typing', 'call'];

/** Конец блока события Server-Sent Events: пустая строка. */
const BLOCK_END = String.fromCharCode(10, 10);

/** Источник событий: EventSource браузера или чтение потока через fetch с заголовком (виджет, C3). */
type Source = { close(): void; addEventListener(type: string, listener: () => void): void; readyState: number };

/**
 * Поток через fetch с заголовком Authorization (виджет, веха C3): токен виджета не попадает в адрес и журналы прокси,
 * EventSource заголовков не умеет. Разбирает строки "event:" потока Server-Sent Events. Обрыв: событие error с
 * readyState CLOSED, дальше общий порядок: опрос раз в 5 секунд и новая попытка через 30 секунд.
 */
class HeaderSource implements Source {
  readyState = 0;
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly controller = new AbortController();
  constructor(url: string, headers: Record<string, string>) {
    void this.run(url, headers);
  }
  addEventListener(type: string, listener: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  close(): void {
    this.readyState = 2;
    this.controller.abort();
  }
  private fire(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
  private async run(url: string, headers: Record<string, string>): Promise<void> {
    try {
      const response = await fetch(url, { headers: { ...headers, accept: 'text/event-stream' }, signal: this.controller.signal, cache: 'no-store' });
      if (!response.ok || !response.body) throw new Error('stream');
      this.readyState = 1;
      this.fire('open');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf(BLOCK_END)) >= 0) {
          const kind = /^event: (.+)$/m.exec(buffer.slice(0, cut))?.[1];
          buffer = buffer.slice(cut + 2);
          if (kind) this.fire(kind);
        }
      }
    } catch {
      // Обрыв или отказ: ниже общий путь ошибки.
    }
    if (this.readyState === 2) return;
    this.readyState = 2;
    this.fire('error');
  }
}

type Channel = {
  url: string;
  /** Заголовки запроса потока: у виджета токен (C3), берутся заново при каждом открытии (токен продлевается). */
  headers: (() => Record<string, string>) | null;
  /** Время показа страницы: при первом открытии сервер сообщит, если обращение изменилось после него. */
  since: string | null;
  /**
   * С каким since поток открыт сейчас: undefined - ещё не открывался, null - открыт без since (или открыт заново).
   * Подписчик с более ранним since, пришедший позже, сам спрашивает сервер об изменениях.
   */
  openedSince: string | null | undefined;
  source: Source | null;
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
  const address = channel.since ? `${channel.url}&since=${encodeURIComponent(channel.since)}` : channel.url;
  if (!channel.headers && typeof EventSource === 'undefined') return startPolling(channel);
  const source: Source = channel.headers ? new HeaderSource(address, channel.headers()) : new EventSource(address);
  channel.openedSince = channel.since;
  channel.since = null;
  channel.source = source;
  waitForOpen(channel);
  source.addEventListener('open', () => {
    clear(channel.wait, 'timeout');
    channel.wait = null;
    clear(channel.reopen, 'timeout');
    channel.reopen = null;
    // Поток вернулся после опроса: между последним опросом и открытием могли быть изменения, страница перечитывается.
    const wasPolling = channel.poll !== null;
    stopPolling(channel);
    if (wasPolling) emit(channel, 'resync');
  });
  for (const signal of SIGNALS) source.addEventListener(signal, () => emit(channel, signal));
  source.addEventListener('limit', () => {
    close(channel);
    startPolling(channel);
  });
  source.addEventListener('error', () => {
    if (source.readyState === 2) {
      close(channel);
      startPolling(channel);
    } else if (channel.wait === null) waitForOpen(channel);
  });
}

const earlier = (a: string, b: string): boolean => Date.parse(a) < Date.parse(b);

/**
 * Подписчик со временем показа (since) пришёл в канал, который открыл другой подписчик (проверка 07.12.2026): адрес
 * потока уже задан, сервер о более раннем since не знает. Поток ещё не открывался (скрытая вкладка): он откроется с
 * самым ранним since. Иначе один короткий запрос "изменилось ли после since" (тот же, что у запасного опроса), и при
 * изменении сигнал changed только этому подписчику.
 */
function catchUp(channel: Channel, since: string, handler: Handler): void {
  if (channel.openedSince === undefined) {
    if (!channel.since || earlier(since, channel.since)) channel.since = since;
    return;
  }
  if (channel.openedSince !== null && !earlier(since, channel.openedSince)) return;
  const request = (target: string, init?: RequestInit) => fetch(target, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), ...channel.headers?.() } });
  void checkChangedSince(channel.url, since, request).then((check) => {
    if (check?.changed && channel.handlers.has(handler)) handler('changed');
  });
}

export function subscribeLive(url: string, handler: Handler, since: string | null = null, headers: (() => Record<string, string>) | null = null): () => void {
  let channel = channels.get(url);
  if (!channel) {
    const created: Channel = {
      url,
      headers,
      since,
      openedSince: undefined,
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
    channel.handlers.add(handler);
  } else {
    channel.handlers.add(handler);
    if (since) catchUp(channel, since, handler);
  }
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
export function useLive(url: string | null, handler: Handler, since: string | null = null, headers: (() => Record<string, string>) | null = null): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    if (!url) return;
    return subscribeLive(url, (signal) => latest.current(signal), since, headers);
    // since нужен только при подписке: смена времени показа поток не переоткрывает.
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
