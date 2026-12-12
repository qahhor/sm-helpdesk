'use client';

import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import { cn } from '@/ui/cn';

// Вкладки внутри статьи (EXT1-4b, решение 0345) по образцу WAI-ARIA Tabs: кнопки role="tab" в role="tablist",
// активная кнопка в порядке Tab одна (roving tabindex), стрелки влево и вправо, Home и End переключают сразу.
// Содержимое всех вкладок приходит готовой разметкой с сервера (DocView) и лежит на странице целиком: невыбранные
// панели скрыты атрибутом hidden, поиск по странице браузера и индекс поисковиков видят текст всех вкладок.
// Без скриптов видна первая вкладка. Страница печати вкладки не показывает: там DocView ставит их подряд.

export function DocTabs({ id, titles, panels }: { id: string; titles: string[]; panels: ReactNode[] }) {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const select = (index: number) => {
    const next = (index + titles.length) % titles.length;
    setActive(next);
    refs.current[next]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const moves: Record<string, () => void> = {
      ArrowRight: () => select(active + 1),
      ArrowLeft: () => select(active - 1),
      Home: () => select(0),
      End: () => select(titles.length - 1),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };
  return (
    <div data-block={id} data-tabs="" className="flex flex-col gap-3 rounded-control border border-border p-3">
      <div role="tablist" className="-mx-1 flex gap-1 overflow-x-auto border-b border-border px-1">
        {titles.map((title, index) => (
          <button
            key={index}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${index}`}
            aria-selected={index === active}
            aria-controls={`${id}-panel-${index}`}
            tabIndex={index === active ? 0 : -1}
            onClick={() => setActive(index)}
            onKeyDown={onKeyDown}
            className={cn(
              'inline-flex min-h-control shrink-0 items-center border-b-2 px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
              index === active ? 'border-primary font-semibold text-foreground' : 'border-transparent font-medium text-secondary-foreground hover:text-foreground',
            )}
          >
            {title}
          </button>
        ))}
      </div>
      {panels.map((panel, index) => (
        <div
          key={index}
          role="tabpanel"
          id={`${id}-panel-${index}`}
          aria-labelledby={`${id}-tab-${index}`}
          hidden={index !== active}
          tabIndex={0}
          className="flex flex-col gap-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {panel}
        </div>
      ))}
    </div>
  );
}
