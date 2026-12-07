'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/components/button';
import { createSender, type Sender, type SenderState, type SendOutcome, type SendStore } from '@/ui/realtime/send-queue';

// Неотправленное сообщение чата в портале, виджете и на сайте (веха C7, поток Д; решение 0277). Логика очереди в
// src/ui/realtime/send-queue.ts; здесь только связь с браузером: хранилище, событие online, возврат на вкладку и
// пометка "не отправлено" под полем с кнопкой "Повторить" и предложением отправить текст обращением или письмом.

export type UnsentLabels = { mark: string; waiting: string; busy: string; sending: string; retry: string; offer: string };

const IDLE: SenderState = { phase: 'idle', unsent: null, offer: false, refused: null, retryStatus: null };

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
}): { state: SenderState; submit(body: string): void; retry(): void; drop(): void } {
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
  };
}

/**
 * Пометка под полем: "не отправлено", что будет дальше, "Повторить"; через 5 минут без связи предложение отправить
 * текст обычным обращением или письмом (fallback: ссылка или кнопка страницы).
 */
export function UnsentNotice({ state, labels, onRetry, fallback = null, id }: { state: SenderState; labels: UnsentLabels; onRetry(): void; fallback?: ReactNode; id?: string }) {
  if (!state.unsent || state.phase === 'idle') return null;
  const sending = state.phase === 'sending';
  return (
    <div id={id} role="status" className="flex flex-col gap-2 rounded-card border border-warning bg-warning-bg px-3 py-2 text-sm text-foreground" data-unsent={state.phase}>
      <p>
        <span className="font-semibold">{labels.mark}.</span> {sending ? labels.sending : state.retryStatus === 429 ? labels.busy : labels.waiting}
      </p>
      {state.offer && (
        <p data-unsent-offer="">
          {labels.offer} {fallback}
        </p>
      )}
      <Button type="button" size="small" variant="secondary" className="self-start" disabled={sending} onClick={onRetry}>
        {labels.retry}
      </Button>
    </div>
  );
}
