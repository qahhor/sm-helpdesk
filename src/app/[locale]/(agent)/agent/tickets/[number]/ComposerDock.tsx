'use client';

import { type ReactNode, useEffect, useRef } from 'react';

/** Переменная высоты прилипшего поля ответа: её берёт правило нижнего отступа прокрутки в src/app/globals.css. */
export const COMPOSER_DOCK_VAR = '--hub-composer-dock';

/**
 * Редактор закреплён в пределах ленты. Прокрутка к элементам выше него учитывает его высоту (решение 0575).
 * Если после раскрытия редактора, выбора файлов или поворота устройства останется меньше трети окна,
 * оставляем поле в потоке. Так начало длинного ответа и предупреждения всегда доступны.
 */
export function ComposerDock({ className, children }: { className?: string; children: ReactNode }) {
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = dock.current;
    if (!element) return;
    const root = document.documentElement;
    const measure = () => {
      const height = Math.ceil(element.getBoundingClientRect().height);
      const fits = height <= window.innerHeight * 2 / 3;
      element.toggleAttribute('data-in-flow', !fits);
      if (fits) root.style.setProperty(COMPOSER_DOCK_VAR, `${height}px`);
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
    <div ref={dock} data-composer-dock="" className={`${className ?? ''} data-in-flow:static`}>
      {children}
    </div>
  );
}
