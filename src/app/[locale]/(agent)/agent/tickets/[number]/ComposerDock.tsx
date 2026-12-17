'use client';

import { type ReactNode, useEffect, useRef } from 'react';

/** Переменная высоты прилипшего поля ответа: её берёт правило нижнего отступа прокрутки в src/app/globals.css. */
export const COMPOSER_DOCK_VAR = '--hub-composer-dock';

/**
 * Обёртка поля ответа. Ниже 1024 px поле прилипает к низу экрана (ТЗ UX-S-11) и на телефоне 360 x 740 занимает около
 * половины окна: плашка "Применить сейчас", сообщение о смене статуса и напоминание об отметке вставали под него
 * (решение 0575, пункт 17). Пока обёртка прилипает, её высота лежит в переменной страницы, и элементы обращения получают
 * нижний отступ прокрутки на эту высоту: фокус и прокрутка к ним оставляют их над полем. На ноутбуке поле в потоке
 * страницы, переменной нет.
 */
export function ComposerDock({ className, children }: { className?: string; children: ReactNode }) {
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = dock.current;
    if (!element) return;
    const root = document.documentElement;
    const measure = () => {
      if (getComputedStyle(element).position === 'sticky') root.style.setProperty(COMPOSER_DOCK_VAR, `${Math.ceil(element.getBoundingClientRect().height)}px`);
      else root.style.removeProperty(COMPOSER_DOCK_VAR);
    };
    measure();
    // Высота меняется с текстом и раскрытием "Ещё", положение с шириной окна (поворот телефона).
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      root.style.removeProperty(COMPOSER_DOCK_VAR);
    };
  }, []);
  return (
    <div ref={dock} data-composer-dock="" className={className}>
      {children}
    </div>
  );
}
