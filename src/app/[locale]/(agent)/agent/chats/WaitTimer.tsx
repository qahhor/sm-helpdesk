'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/ui/cn';

// Таймер ожидания чата (ТЗ 19.14): минуты и секунды с последнего сообщения; цвет меняется за 20% до срока первого
// ответа (как FR-SLA-06) и после срока. serverNow: время показа страницы (HDT2, И26): до загрузки скриптов таймер
// показывает ожидание на этот момент, а не "0:00".

const pad = (n: number) => String(n).padStart(2, '0');

export function WaitTimer({ since, due, start, serverNow, labels }: { since: string; due: string | null; start: string; serverNow: number; labels: { soon: string; breached: string } }) {
  const [now, setNow] = useState<number>(serverNow);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const text = `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;
  const dueAt = due ? Date.parse(due) : null;
  const soonAt = dueAt !== null ? dueAt - (dueAt - Date.parse(start)) * 0.2 : null;
  const phase = dueAt !== null && now >= dueAt ? 'breached' : soonAt !== null && now >= soonAt ? 'soon' : 'ok';
  return (
    <span className={cn('tabular-nums', phase === 'breached' ? 'font-semibold text-destructive' : phase === 'soon' ? 'font-semibold text-warning' : 'text-secondary-foreground')}>
      {text}
      {phase !== 'ok' && <span className="sr-only"> {phase === 'breached' ? labels.breached : labels.soon}</span>}
    </span>
  );
}
