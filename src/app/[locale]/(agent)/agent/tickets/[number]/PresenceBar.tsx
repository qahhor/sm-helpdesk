'use client';

import { useEffect, useRef, useState } from 'react';
import type { PresenceEntry } from '@/modules/hdt/api';
import { ticketStreamUrl, useLive } from '@/ui/realtime/live';
import { presenceAction, presenceListAction } from './actions';

// Кто ещё открыл обращение и кто печатает (FR-AG-12, решение 10). Своя отметка живёт 60 секунд и продлевается раз в
// 25 секунд и при вводе. Список коллег приходит по сигналу потока "присутствие" (веха C0, ТЗ 19.9: присутствие идёт
// отдельным лёгким каналом, без опроса); без потока его обновляет запасной опрос раз в 5 секунд.

export const TYPING_EVENT = 'hub:agent-typing';
const TOUCH_MS = 25_000;
const TYPING_MS = 10_000;

export type PresenceLabels = { viewing: string; typing: string };

export function PresenceBar({ number, labels }: { number: number; labels: PresenceLabels }) {
  const [people, setPeople] = useState<PresenceEntry[]>([]);
  const typedAt = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const touch = () => {
      if (document.visibilityState === 'hidden') return;
      const mode = Date.now() - typedAt.current < TYPING_MS ? 'typing' : 'viewing';
      presenceAction({ number, mode })
        .then((list) => alive.current && setPeople(list))
        .catch(() => undefined);
    };
    let idle: number | undefined;
    const onTyping = () => {
      const first = Date.now() - typedAt.current >= TYPING_MS;
      typedAt.current = Date.now();
      if (first) touch();
      // Отметка "печатает" снимается через 10 секунд после последнего ввода, а не на следующем продлении.
      window.clearTimeout(idle);
      idle = window.setTimeout(touch, TYPING_MS + 100);
    };
    touch();
    const timer = window.setInterval(touch, TOUCH_MS);
    window.addEventListener(TYPING_EVENT, onTyping);
    document.addEventListener('visibilitychange', touch);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      window.clearTimeout(idle);
      window.removeEventListener(TYPING_EVENT, onTyping);
      document.removeEventListener('visibilitychange', touch);
    };
  }, [number]);

  useLive(ticketStreamUrl(number), (signal) => {
    if (signal !== 'presence' && signal !== 'poll' && signal !== 'resync') return;
    presenceListAction({ number })
      .then((list) => alive.current && setPeople(list))
      .catch(() => undefined);
  });

  return (
    <p className="min-h-5 text-sm text-muted-foreground" aria-live="polite" data-presence={people.length}>
      {people.map((person) => (person.mode === 'typing' ? labels.typing : labels.viewing).replace('{name}', person.name)).join(' · ')}
    </p>
  );
}
