'use client';

import { ChevronDown } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { cn } from '@/ui/cn';
import { buttonVariants } from './button';

// Меню-панель у кнопки (план U1, принцип 2; решение 0300): "Статус", "Ещё" и "Решено" в шапке обращения. Внутри не
// пункты меню, а обычные формы и кнопки окон, поэтому это details, а не DropdownMenu: раскрывается и отправляет
// формы без скриптов. Со скриптами панель закрывается по Esc (фокус возвращается на кнопку) и по нажатию вне её;
// пока открыто окно (передача, объединение), панель не закрывается, чтобы фокус вернулся на свою кнопку.

/**
 * Закрытие раскрытой панели details по Esc (фокус на summary), по нажатию вне и после отправки формы из неё. Общее для
 * DisclosureMenu и меню языка шапки справки (HDK1 Д8).
 */
export function useDetailsClose(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const onPointer = (event: PointerEvent) => {
      if (!menu.open || menu.contains(event.target as Node)) return;
      if (document.querySelector('[role="dialog"]')) return;
      menu.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !menu.open) return;
      menu.open = false;
      menu.querySelector<HTMLElement>('summary')?.focus();
    };
    // Форма из панели ушла: после перехода на страницу с итогом меню закрыто, а не висит открытым над ним.
    const onSubmit = () => {
      menu.open = false;
    };
    document.addEventListener('pointerdown', onPointer);
    menu.addEventListener('keydown', onKey);
    menu.addEventListener('submit', onSubmit);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      menu.removeEventListener('keydown', onKey);
      menu.removeEventListener('submit', onSubmit);
    };
  }, [ref]);
}

export function DisclosureMenu({
  label,
  name,
  ariaLabel,
  variant = 'secondary',
  align = 'end',
  panelClassName,
  children,
}: {
  label: ReactNode;
  /** Имя меню в разметке (data-menu): по нему его находят клавиши страницы и браузерные тесты. */
  name: string;
  /** Полное название, если на кнопке короткое (видимый текст входит в него). */
  ariaLabel?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  align?: 'start' | 'end';
  panelClassName?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useDetailsClose(ref);

  return (
    <details ref={ref} data-menu={name} className="group/menu relative">
      <summary aria-label={ariaLabel} className={cn(buttonVariants({ variant }), 'cursor-pointer list-none')}>
        {label}
        <ChevronDown className="size-4 motion-safe:transition-transform group-open/menu:rotate-180" aria-hidden />
      </summary>
      <div
        className={cn(
          'absolute top-full z-dropdown mt-1 flex w-72 flex-col gap-1 rounded-card border border-border bg-popover p-2 text-sm text-popover-foreground shadow-card',
          align === 'end' ? 'end-0' : 'start-0',
          panelClassName,
        )}
      >
        {children}
      </div>
    </details>
  );
}
