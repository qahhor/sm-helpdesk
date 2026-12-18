'use client';

import { type ReactNode, useEffect, useRef } from 'react';

// Прокручиваем только список. Положение документа и фокус редактора при обновлении переписки не трогаем.
export function DialogScroll({ current, children }: { current: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const reveal = () => {
      const row = el.querySelector('[aria-current="page"]');
      if (!row) return;
      const bounds = el.getBoundingClientRect();
      const item = row.getBoundingClientRect();
      if (item.top < bounds.top || item.bottom > bounds.bottom) el.scrollTop += item.top - bounds.top - (bounds.height - item.height) / 2;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    return () => observer.disconnect();
  }, [current]);
  return (
    <div
      ref={box}
      className="min-h-0 overflow-y-auto overscroll-contain"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>('[data-dialog-number]')];
        const at = links.findIndex((link) => link === event.target);
        if (at < 0) return;
        event.preventDefault();
        links[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
      }}
    >
      {children}
    </div>
  );
}
