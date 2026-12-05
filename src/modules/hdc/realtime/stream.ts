import 'server-only';
import { type LiveKind, subscribe } from './hub';

// Модуль hdc: ответ потока событий Server-Sent Events (ТЗ 19.9, 19.15; веха C0, план C0, решение 18). Сервер шлёт
// сигналы, браузер перечитывает страницу сам. Каждые 25 секунд служебная строка (прокси не закрывают соединение),
// раз в минуту перепроверка права (C-T12), не дольше 15 минут на поток: браузер переподключается сам и заново
// проходит проверку сессии. Переподключение с Last-Event-ID получает "resync": пропущенное догружается перечитыванием
// страницы, дублей нет.

export const HEARTBEAT_MS = 25_000;
export const RECHECK_MS = 60_000;
export const MAX_STREAM_MS = 15 * 60_000;
/** Через сколько миллисекунд браузеру переподключаться после обрыва. */
const RETRY_MS = 3_000;

export type StreamOptions = {
  signal: AbortSignal;
  userId: string;
  staff: boolean;
  ticketId: string | null;
  queue: boolean;
  /** Переподключение: браузер прислал Last-Event-ID. */
  resumed: boolean;
  /** Первый сигнал после "ready": обращение изменилось между показом страницы и открытием потока. */
  initial?: LiveKind | null;
  /** Право ещё действует (обращение видно актору). false: поток закрывается. */
  recheck: () => Promise<boolean>;
  timers?: { heartbeatMs?: number; recheckMs?: number; maxMs?: number };
};

const HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-store, no-transform',
  Connection: 'keep-alive',
  // Прокси nginx и похожие не копят ответ (Caddy отдаёт text/event-stream сразу сам).
  'X-Accel-Buffering': 'no',
};

export function openEventStream(opts: StreamOptions): Response {
  const encoder = new TextEncoder();
  let serial = Date.now();
  let cleanup: () => void = () => undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      const event = (kind: LiveKind | 'ready') => write(`id: ${++serial}\nevent: ${kind}\ndata: {}\n\n`);
      const result = subscribe({ userId: opts.userId, staff: opts.staff, ticketId: opts.ticketId, queue: opts.queue, send: event });
      if (!result.ok) {
        write(`event: limit\ndata: {"reason":"${result.reason}"}\n\n`);
        controller.close();
        return;
      }
      const beat = setInterval(() => write(': ping\n\n'), opts.timers?.heartbeatMs ?? HEARTBEAT_MS);
      const check = setInterval(() => {
        opts.recheck().then(
          (ok) => !ok && close(),
          () => close(),
        );
      }, opts.timers?.recheckMs ?? RECHECK_MS);
      const end = setTimeout(() => close(), opts.timers?.maxMs ?? MAX_STREAM_MS);
      function close() {
        if (closed) return;
        closed = true;
        if (result.ok) result.off();
        clearInterval(beat);
        clearInterval(check);
        clearTimeout(end);
        opts.signal.removeEventListener('abort', close);
        try {
          controller.close();
        } catch {
          // Поток уже закрыт браузером.
        }
      }
      cleanup = close;
      opts.signal.addEventListener('abort', close);
      write(`retry: ${RETRY_MS}\n\n`);
      event(opts.resumed ? 'resync' : 'ready');
      if (!opts.resumed && opts.initial) event(opts.initial);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, { headers: HEADERS });
}
