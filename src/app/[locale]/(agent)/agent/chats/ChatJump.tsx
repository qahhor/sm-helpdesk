'use client';

import { ArrowDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/components/button';

// В длинной переписке следуем за новыми репликами, пока сотрудник не прокрутил ленту вверх.
// Чтение ранней истории, переходы по якорям и фокус редактора не прерываем.
export function ChatJump({ label, history }: { label: string; history: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const [behind, setBehind] = useState(false);
  useEffect(() => {
    const dock = button.current?.closest<HTMLElement>('[data-composer-dock]');
    const timeline = dock?.closest('[data-conversation]')?.querySelector<HTMLElement>('[data-timeline]');
    if (!dock || !timeline) return;
    let follow = !history && !window.location.hash;
    const measure = (advance: boolean) => {
      const last = timeline.querySelector<HTMLElement>('#latest-message');
      if (!last || dock.hasAttribute('data-in-flow')) {
        setBehind(false);
        return;
      }
      const rect = last.getBoundingClientRect();
      const covered = rect.bottom > dock.getBoundingClientRect().top + 1;
      if (advance && follow && covered) {
        last.scrollIntoView({ block: 'nearest' });
        return;
      }
      follow = !covered;
      setBehind(covered);
    };
    const scroll = () => measure(false);
    const resize = new ResizeObserver(() => measure(true));
    resize.observe(timeline);
    resize.observe(dock);
    window.addEventListener('scroll', scroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', scroll);
      resize.disconnect();
    };
  }, [history]);
  return (
    <Button ref={button} type="button" size="icon" variant="secondary" aria-label={label} title={label}
      className={behind ? 'absolute end-4 bottom-full mb-2 rounded-chip shadow-card' : 'hidden'}
      onClick={() => document.getElementById('latest-message')?.scrollIntoView({ block: 'nearest' })}>
      <ArrowDown aria-hidden className="size-4" />
    </Button>
  );
}
