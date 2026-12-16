'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import { cn } from '@/ui/cn';

/**
 * Итог действия после перехода на страницу (сообщение над формой): при появлении получает фокус, чтобы программа
 * экранного доступа прочла его, а фокус не оставался в начале страницы. Рамка фокуса как у карточек. Отступ сверху
 * на высоту закреплённой панели (scroll-mt-header) задаёт страница, где сообщение стоит ниже начала.
 * trigger нужен форме без перехода (useActionState): новый ответ сервера снова переводит фокус на сообщение.
 * dropParams: отметки итога в адресе (done, error), которые снимаются после показа (HDT2, И18): перечитанная
 * страница и ссылка из истории не повторяют итог.
 */
export function FocusNotice({ children, className, trigger, dropParams }: { children: ReactNode; className?: string; trigger?: unknown; dropParams?: readonly string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const drop = dropParams?.join(',') ?? '';
  useEffect(() => {
    box.current?.focus();
  }, [trigger]);
  useEffect(() => {
    if (!drop) return;
    const url = new URL(window.location.href);
    for (const name of drop.split(',')) url.searchParams.delete(name);
    // Next.js связывает replaceState со своим маршрутизатором: состояние передаётся null, как в его документации.
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, [drop]);
  return (
    <div ref={box} tabIndex={-1} data-focus-notice className={cn('rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
      {children}
    </div>
  );
}
