'use client';

import { useEffect, useRef, useState } from 'react';
import type { PresenceEntry } from '@/modules/hdt/api';
import { ticketStreamUrl, useLive } from '@/ui/realtime/live';
import { SETTLE_MS, WORKSPACE_API, workspaceGet, workspacePost } from '@/ui/agent/workspace-requests';

// Кто ещё открыл обращение и кто печатает (FR-AG-12, решение 10). Своя отметка живёт 60 секунд и продлевается раз в
// 25 секунд и при вводе. Список коллег приходит по сигналу потока "присутствие" (веха C0, ТЗ 19.9: присутствие идёт
// отдельным лёгким каналом, без опроса); без потока его обновляет запасной опрос раз в 5 секунд. Отметка и список идут
// обычными запросами к /api/agent/presence, а не действиями сервера: не стоят в очереди действий сотрудника (IMP2, 3).

export const TYPING_EVENT = 'hub:agent-typing';
const TOUCH_MS = 25_000;
const TYPING_MS = 10_000;

/** live: метка "Живой чат" (C3); clientTyping: "Клиент печатает" по сигналу потока. */
export type PresenceLabels = { viewing: string; typing: string; live?: string; clientTyping?: string };

export function PresenceBar({ number, labels, live = false }: { number: number; labels: PresenceLabels; live?: boolean }) {
  const [people, setPeople] = useState<PresenceEntry[]>([]);
  const [clientTyping, setClientTyping] = useState(false);
  const clientTimer = useRef<number | undefined>(undefined);
  const typedAt = useRef(0);
  const replying = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const touch = () => {
      if (document.visibilityState === 'hidden') return;
      const mode = Date.now() - typedAt.current < TYPING_MS ? 'typing' : 'viewing';
      workspacePost<PresenceEntry[]>(WORKSPACE_API.presence, { number, mode, ...(mode === 'typing' && replying.current ? { reply: true } : {}) })
        .then((list) => alive.current && setPeople(list))
        .catch(() => undefined);
    };
    let idle: number | undefined;
    const onTyping = (event: Event) => {
      replying.current = (event as CustomEvent<{ reply?: boolean }>).detail?.reply === true;
      const first = Date.now() - typedAt.current >= TYPING_MS;
      typedAt.current = Date.now();
      if (first) touch();
      // Отметка "печатает" снимается через 10 секунд после последнего ввода, а не на следующем продлении.
      window.clearTimeout(idle);
      idle = window.setTimeout(touch, TYPING_MS + 100);
    };
    // Первая отметка после паузы открытия страницы (SETTLE_MS): не делит сервер с первым действием сотрудника.
    const first = window.setTimeout(touch, SETTLE_MS);
    const timer = window.setInterval(touch, TOUCH_MS);
    window.addEventListener(TYPING_EVENT, onTyping);
    document.addEventListener('visibilitychange', touch);
    return () => {
      alive.current = false;
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.clearTimeout(idle);
      window.clearTimeout(clientTimer.current);
      window.removeEventListener(TYPING_EVENT, onTyping);
      document.removeEventListener('visibilitychange', touch);
    };
  }, [number]);

  useLive(ticketStreamUrl(number), (signal) => {
    // "Клиент печатает" в живом чате (C3, CH-41): сигнал без данных, признак гаснет через 12 секунд или с сообщением.
    if (signal === 'typing') {
      setClientTyping(true);
      window.clearTimeout(clientTimer.current);
      clientTimer.current = window.setTimeout(() => setClientTyping(false), 12_000);
      return;
    }
    if (signal === 'changed') setClientTyping(false);
    if (signal !== 'presence' && signal !== 'poll' && signal !== 'resync') return;
    workspaceGet<PresenceEntry[]>(`${WORKSPACE_API.presence}?number=${number}`)
      .then((list) => alive.current && setPeople(list))
      .catch(() => undefined);
  });

  return (
    <p className="min-h-5 text-sm text-muted-foreground" aria-live="polite" data-presence={people.length}>
      {[
        ...(live && labels.live ? [labels.live] : []),
        ...(clientTyping && labels.clientTyping ? [labels.clientTyping] : []),
        ...people.map((person) => (person.mode === 'typing' ? labels.typing : labels.viewing).replace('{name}', person.name)),
      ].join(' · ')}
    </p>
  );
}
