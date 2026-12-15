'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import { cn } from '@/ui/cn';

/**
 * Итог действия после перехода на страницу (сообщение над формой): при появлении получает фокус, чтобы программа
 * экранного доступа прочла его, а фокус не оставался в начале страницы. Рамка фокуса как у карточек. Отступ сверху
 * на высоту закреплённой панели (scroll-mt-header) задаёт страница, где сообщение стоит ниже начала.
 * trigger нужен форме без перехода (useActionState): новый ответ сервера снова переводит фокус на сообщение.
 */
export function FocusNotice({ children, className, trigger }: { children: ReactNode; className?: string; trigger?: unknown }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, [trigger]);
  return (
    <div ref={box} tabIndex={-1} data-focus-notice className={cn('rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
      {children}
    </div>
  );
}
