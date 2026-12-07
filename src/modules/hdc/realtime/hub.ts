import 'server-only';
import { createListenClient, type ListenClient } from '@/db/listen';
import { logEvent } from '@/lib/log';

// Модуль hdc: раздача уведомлений потоку событий (ТЗ 19.9, 19.15; веха C0, план C0, решение 18; решение 0261; веха C3,
// сигналы "печатает" k и y).
// Одно соединение LISTEN hub_tickets на процесс web. Уведомление несёт только вид, идентификатор обращения и кому оно
// видно (миграция 0263). Подписчик подписан на одно обращение, право на которое проверено запросом от его актора при
// подписке и раз в минуту, или на появление новых обращений (сотрудник, плашка очереди). Содержимое в поток не
// идёт: страница по сигналу перечитывает свои данные сама.

export type LiveKind = 'changed' | 'presence' | 'created' | 'resync' | 'typing' | 'call';

export type Subscriber = {
  userId: string;
  /** Сотрудник видит и внутренние изменения (заметки, доставка, присутствие). */
  staff: boolean;
  /** Обращение, на которое подписан; null у подписки очереди. */
  ticketId: string | null;
  /** Подписка очереди: сигнал о новом обращении (только сотрудник). */
  queue: boolean;
  send(kind: LiveKind): void;
};

/** Сколько потоков одновременно у одного пользователя (19.15) и у одного процесса (C-T13). */
export const STREAMS_PER_USER = 3;
export const STREAMS_PER_PROCESS = 1000;

const KIND: Record<string, LiveKind> = { m: 'changed', e: 'changed', t: 'changed', d: 'changed', p: 'presence', c: 'created', k: 'typing', y: 'typing', v: 'call' };
const PAYLOAD = /^([metdpckyv]):([0-9a-f-]{36}):([as])$/;

type State = { subs: Set<Subscriber>; client: ListenClient | null; connecting: Promise<void> | null; retry: number; timer: ReturnType<typeof setTimeout> | null; factory: () => ListenClient };
const shared = globalThis as typeof globalThis & { __hubLive?: State };
const state = (): State => (shared.__hubLive ??= { subs: new Set(), client: null, connecting: null, retry: 0, timer: null, factory: createListenClient });

/** Разбор уведомления и раздача. Чужое обращение подписчику не уходит, внутреннее клиенту не уходит (C-T12). */
export function dispatchNotification(payload: string): void {
  const match = PAYLOAD.exec(payload);
  if (!match) return;
  const [, code, ticketId, scope] = match as unknown as [string, string, string, 'a' | 's'];
  const kind = KIND[code];
  if (!kind) return;
  for (const sub of state().subs) {
    if (kind === 'created') {
      if (sub.queue && sub.staff) sub.send('created');
      continue;
    }
    // Карточка звонка (веха C6, CH-46): v несёт идентификатор сотрудника, чей внутренний номер звонит. Сигнал только
    // его подписке рабочего места, без данных звонка: карточка читает звонок от имени сотрудника.
    if (kind === 'call') {
      if (sub.queue && sub.staff && sub.userId === ticketId) sub.send('call');
      continue;
    }
    if (sub.ticketId !== ticketId) continue;
    // "Печатает" в живом чате (веха C3, CH-41): k - печатает клиент, видят сотрудники; y - печатает поддержка, видит
    // клиент (без имени сотрудника). Сигнал без данных и без записи в журнал (ТЗ 19.9).
    if (code === 'k' && !sub.staff) continue;
    if (code === 'y' && sub.staff) continue;
    if (scope === 's' && !sub.staff) continue;
    sub.send(kind);
  }
}

async function connect(): Promise<void> {
  const s = state();
  if (s.client || s.connecting) return s.connecting ?? undefined;
  s.connecting = (async () => {
    const client = s.factory();
    client.on('notification', (message: { channel: string; payload?: string }) => {
      if (message.channel === 'hub_tickets' && message.payload) dispatchNotification(message.payload);
    });
    client.on('error', (error: Error) => {
      logEvent('warn', 'live.listen_error', { error: error.message });
      // Ошибка во время подключения разбирается в catch ниже: переподключение планируется из одного места.
      if (s.client === client) drop(client);
    });
    try {
      await client.connect();
      await client.query('LISTEN hub_tickets');
    } catch (error) {
      void client.end().catch(() => undefined);
      throw error;
    }
    // Последний подписчик ушёл, пока шло подключение: соединение не держится без нужды (проверка C0).
    if (s.subs.size === 0) {
      void client.end().catch(() => undefined);
      return;
    }
    s.client = client;
    // После переподключения подписчики могли пропустить уведомления: страница перечитывается.
    if (s.retry > 0) for (const sub of s.subs) sub.send('resync');
    s.retry = 0;
  })()
    .catch((error: unknown) => {
      logEvent('warn', 'live.listen_failed', { error: error instanceof Error ? error.message : 'ошибка' });
      scheduleReconnect();
    })
    .finally(() => {
      s.connecting = null;
    });
  return s.connecting;
}

function drop(client: ListenClient): void {
  const s = state();
  if (s.client === client) s.client = null;
  void client.end().catch(() => undefined);
  scheduleReconnect();
}

function scheduleReconnect(): void {
  const s = state();
  if (s.subs.size === 0 || s.timer) return;
  s.retry += 1;
  const delay = Math.min(30_000, 500 * 2 ** Math.min(s.retry, 6));
  s.timer = setTimeout(() => {
    s.timer = null;
    void connect();
  }, delay);
  s.timer.unref?.();
}

export type SubscribeResult = { ok: true; off: () => void } | { ok: false; reason: 'user_limit' | 'process_limit' };

/** Подписка. Предел потоков на пользователя и на процесс (C-T13). Соединение LISTEN открывается при первой подписке. */
export function subscribe(sub: Subscriber): SubscribeResult {
  const s = state();
  if (s.subs.size >= STREAMS_PER_PROCESS) return { ok: false, reason: 'process_limit' };
  let mine = 0;
  for (const other of s.subs) if (other.userId === sub.userId) mine += 1;
  if (mine >= STREAMS_PER_USER) return { ok: false, reason: 'user_limit' };
  s.subs.add(sub);
  void connect();
  return {
    ok: true,
    off: () => {
      s.subs.delete(sub);
      // Последний подписчик ушёл: соединение закрывается, процесс не держит его без нужды.
      if (s.subs.size === 0 && s.client) {
        const client = s.client;
        s.client = null;
        void client.end().catch(() => undefined);
      }
    },
  };
}

/** Открытых потоков в процессе: для наблюдения (19.15 "число открытых потоков"). */
export function liveStreamCount(): number {
  return state().subs.size;
}

/** Тесты: своё соединение LISTEN (например, к тестовой базе) и сброс подписчиков. */
export function setListenFactoryForTests(factory: (() => ListenClient) | null): void {
  const s = state();
  s.factory = factory ?? createListenClient;
  for (const sub of [...s.subs]) s.subs.delete(sub);
  if (s.client) void s.client.end().catch(() => undefined);
  s.client = null;
  s.retry = 0;
}
