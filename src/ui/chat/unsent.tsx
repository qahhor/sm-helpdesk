'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/components/button';
import { addToDraft, browserDrafts } from '@/ui/drafts';
import { createSender, type Sender, type SenderState, type SendOutcome, type SendStore, unsentVisible } from '@/ui/realtime/send-queue';

// Неотправленное сообщение чата в портале, виджете и на сайте (веха C7, поток Д; решение 0277). Логика очереди в
// src/ui/realtime/send-queue.ts; здесь только связь с браузером: хранилище, событие online, возврат на вкладку и
// пометка "не отправлено" под полем с кнопкой "Повторить" и предложением отправить текст обращением или письмом.

export type UnsentLabels = { mark: string; waiting: string; busy: string; sending: string; retry: string; offer: string; held: string; send: string };

const IDLE: SenderState = { phase: 'idle', unsent: null, offer: false, refused: null, retryStatus: null, failed: false, held: false };

function storageOf(kind: 'local' | 'session'): SendStore | null {
  try {
    if (typeof window === 'undefined') return null;
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Очередь отправки одного поля чата. scope: место на устройстве (пользователь и обращение, у посетителя его
 * сессия); null - только в памяти страницы. send получает текст и ключ клиента и отвечает итогом попытки.
 * onRestore: после перезагрузки страницы неотправленный текст возвращается в поле.
 */
export function useUnsent(opts: {
  scope: string | null;
  storage?: 'local' | 'session';
  enabled?: boolean;
  send(message: { key: string; body: string }): Promise<SendOutcome>;
  onSent?(message: { key: string; body: string }): void;
  onRestore?(body: string): void;
}): { state: SenderState; submit(body: string): void; retry(): void; drop(): void; resume(): void } {
  const [state, setState] = useState<SenderState>(IDLE);
  const sender = useRef<Sender | null>(null);
  // Обработчики страницы меняются при каждой отрисовке: очередь берёт последние через ссылку.
  const handlers = useRef(opts);
  useEffect(() => {
    handlers.current = opts;
  });
  const { scope, storage = 'local', enabled = true } = opts;

  useEffect(() => {
    if (!enabled) return;
    const current = createSender({
      scope: scope ?? 'memory',
      store: scope ? storageOf(storage) : null,
      send: (message) => handlers.current.send(message),
      onSent: (message) => handlers.current.onSent?.(message),
      onState: setState,
    });
    sender.current = current;
    current.restore();
    const restored = current.state().unsent;
    if (restored) handlers.current.onRestore?.(restored.body);
    const online = () => current.retry();
    const visible = () => {
      if (document.visibilityState === 'visible') current.retry();
    };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
      current.dispose();
      if (sender.current === current) sender.current = null;
    };
  }, [scope, storage, enabled]);

  return {
    state,
    submit: (body) => sender.current?.submit(body),
    retry: () => sender.current?.retry(),
    drop: () => sender.current?.drop(),
    resume: () => sender.current?.resume(),
  };
}

/**
 * Переход по ссылке предложения "отправьте обычным обращением" (проверка C7, И2): текст уходит в черновик формы
 * нового обращения (draftKey: черновик этой формы на устройстве; null - некуда), запись очереди снимается, и при
 * следующем открытии страницы сообщение само не уйдёт вторым обращением.
 */
export function handOverUnsent(queue: { state: SenderState; drop(): void }, draftKey: string | null): void {
  const unsent = queue.state.unsent;
  if (unsent && draftKey) addToDraft(browserDrafts(), draftKey, 'description', unsent.body);
  queue.drop();
}

/**
 * Пометка под полем: "не отправлено", что будет дальше, "Повторить"; через 5 минут без связи предложение отправить
 * текст обычным обращением или письмом (fallback: ссылка или кнопка страницы). Только после неудачной попытки:
 * обычная отправка пометки не показывает (проверка C7, И1). Старая запись с устройства (held) сама не уходит: текст в
 * поле и кнопка "Отправить" (onResume; проверка C7, И2). Живая область только на строке текста; кнопка во время
 * отправки aria-disabled, а не disabled: фокус на ней остаётся (проверка C7, И7).
 */
export function UnsentNotice({ state, labels, onRetry, onResume, fallback = null, id }: { state: SenderState; labels: UnsentLabels; onRetry(): void; onResume?(): void; fallback?: ReactNode; id?: string }) {
  if (!unsentVisible(state)) return null;
  const sending = state.phase === 'sending';
  const text = state.held ? labels.held : sending ? labels.sending : state.retryStatus === 429 ? labels.busy : labels.waiting;
  const act = state.held ? (onResume ?? onRetry) : onRetry;
  return (
    <div id={id} className="flex flex-col gap-2 rounded-card border border-warning bg-warning-bg px-3 py-2 text-sm text-foreground" data-unsent={state.held ? 'held' : state.phase}>
      <p role="status">
        <span className="font-semibold">{labels.mark}</span> {text}
      </p>
      {state.offer && (
        <p data-unsent-offer="">
          {labels.offer} {fallback}
        </p>
      )}
      <Button
        type="button"
        size="small"
        variant="secondary"
        className="self-start aria-disabled:opacity-50"
        aria-disabled={sending || undefined}
        onClick={() => {
          if (!sending) act();
        }}
      >
        {state.held ? labels.send : labels.retry}
      </Button>
    </div>
  );
}
