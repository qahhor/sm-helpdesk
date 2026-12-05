'use client';

import { useEffect, useRef } from 'react';

// Поток событий в браузере (ТЗ 19.9; веха C0, план C0, решение 18). Один EventSource на адрес потока для всей страницы:
// подписчики (обновление страницы, присутствие) делят его, предел три потока на пользователя не расходуется зря.
// Нет соединения 10 секунд, сервер отказал пределом или поток закрылся: опрос раз в 5 секунд, пока поток не вернётся.

export type LiveSignal = 'changed' | 'presence' | 'created' | 'resync' | 'poll';
type Handler = (signal: LiveSignal) => void;

const POLL_MS = 5_000;
const OPEN_WAIT_MS = 10_000;
const SIGNALS: readonly LiveSignal[] = ['changed', 'presence', 'created', 'resync'];

type Channel = { source: EventSource | null; handlers: Set<Handler>; poll: number | null; wait: number | null };
const channels = new Map<string, Channel>();

function emit(channel: Channel, signal: LiveSignal): void {
  for (const handler of channel.handlers) handler(signal);
}

function startPolling(channel: Channel): void {
  if (channel.poll !== null) return;
  channel.poll = window.setInterval(() => {
    if (document.visibilityState !== 'hidden') emit(channel, 'poll');
  }, POLL_MS);
}

function stopPolling(channel: Channel): void {
  if (channel.poll !== null) window.clearInterval(channel.poll);
  channel.poll = null;
}

function open(url: string, channel: Channel): void {
  if (typeof EventSource === 'undefined') return startPolling(channel);
  const source = new EventSource(url);
  channel.source = source;
  channel.wait = window.setTimeout(() => startPolling(channel), OPEN_WAIT_MS);
  source.addEventListener('open', () => {
    if (channel.wait !== null) window.clearTimeout(channel.wait);
    channel.wait = null;
    stopPolling(channel);
  });
  for (const signal of SIGNALS) source.addEventListener(signal, () => emit(channel, signal));
  source.addEventListener('limit', () => {
    source.close();
    startPolling(channel);
  });
  source.addEventListener('error', () => {
    // Браузер переподключается сам; если поток закрыт совсем (ответ не 200), переходим на опрос.
    if (source.readyState === EventSource.CLOSED) startPolling(channel);
  });
}

export function subscribeLive(url: string, handler: Handler): () => void {
  let channel = channels.get(url);
  if (!channel) {
    channel = { source: null, handlers: new Set(), poll: null, wait: null };
    channels.set(url, channel);
    open(url, channel);
  }
  channel.handlers.add(handler);
  const own = channel;
  return () => {
    own.handlers.delete(handler);
    if (own.handlers.size > 0) return;
    own.source?.close();
    stopPolling(own);
    if (own.wait !== null) window.clearTimeout(own.wait);
    channels.delete(url);
  };
}

/** Подписка компонента. Обработчик берётся последний, переподписки на каждый показ нет. */
export function useLive(url: string | null, handler: Handler): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    if (!url) return;
    return subscribeLive(url, (signal) => latest.current(signal));
  }, [url]);
}

/** Адрес потока для обращения и для очереди. */
export const ticketStreamUrl = (number: number) => `/api/stream?topic=ticket&ticket=${number}`;
export const QUEUE_STREAM_URL = '/api/stream?topic=queue';

/** На странице есть ввод, который обновление страницы перебьёт (поле ответа с текстом). */
export const LIVE_DIRTY_SELECTOR = '[data-live-dirty]';
