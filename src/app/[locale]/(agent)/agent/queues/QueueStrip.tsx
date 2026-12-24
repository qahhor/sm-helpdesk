'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { QUEUE_LIST } from '@/ui/agent/queue-nav-style';

// На телефоне активная очередь может быть за правым краем при входе по ссылке или после поиска.
export function QueueStrip({ queue, children }: { queue: string; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = ref.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !current) return;
    const reveal = () => {
      if (list.scrollWidth <= list.clientWidth) return;
      const { left, right } = list.getBoundingClientRect();
      const item = current.getBoundingClientRect();
      if (item.left < left || item.right > right) list.scrollLeft += (item.left + item.right - left - right) / 2;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [queue]);
  return <ul ref={ref} className={QUEUE_LIST}>{children}</ul>;
}
