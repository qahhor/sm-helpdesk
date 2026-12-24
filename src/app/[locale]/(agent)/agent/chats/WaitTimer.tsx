'use client';

import { useSyncExternalStore } from 'react';
import { cn } from '@/ui/cn';

// Таймер ожидания чата (ТЗ 19.14): минуты и секунды с последнего сообщения; цвет меняется, когда срок первого ответа
// близок (момент считает сервер, FR-SLA-06), и после срока. serverNow: время показа страницы (HDT2, И26): до загрузки скриптов таймер
// показывает ожидание на этот момент, а не "0:00".

const pad = (n: number) => String(n).padStart(2, '0');

// Одни часы на весь список. Серверная метка нужна и при гидратации страницы.
const ticks = new Set<() => void>();
let clock: number | undefined;
let now: number | undefined;
const readTime = () => now;
function subscribe(tick: () => void) {
  ticks.add(tick);
  if (clock === undefined) {
    now = Date.now();
    clock = window.setInterval(() => {
      now = Date.now();
      for (const listener of ticks) listener();
    }, 1000);
  }
  return () => {
    ticks.delete(tick);
    if (ticks.size) return;
    window.clearInterval(clock);
    clock = undefined;
    now = undefined;
  };
}

export function WaitTimer({ since, due, soon, serverNow, labels }: { since: string; due: string | null; soon: string | null; serverNow: number; labels: { soon: string; breached: string } }) {
  const time = useSyncExternalStore(subscribe, readTime, () => serverNow) ?? serverNow;
  const seconds = Math.max(0, Math.floor((time - Date.parse(since)) / 1000));
  const text = `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;
  const dueAt = due ? Date.parse(due) : null;
  const soonAt = dueAt !== null && soon ? Date.parse(soon) : null;
  const phase = dueAt !== null && time >= dueAt ? 'breached' : soonAt !== null && time >= soonAt ? 'soon' : 'ok';
  return (
    <span className={cn('tabular-nums', phase === 'breached' ? 'font-semibold text-destructive-on-bg' : phase === 'soon' ? 'font-semibold text-label-orange-fg' : 'text-secondary-foreground')}>
      {text}
      {phase !== 'ok' && <span className="ms-1 inline-block text-xs whitespace-normal"> {phase === 'breached' ? labels.breached : labels.soon}</span>}
    </span>
  );
}
