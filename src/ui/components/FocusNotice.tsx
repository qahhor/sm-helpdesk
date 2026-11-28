'use client';

import { type ReactNode, useEffect, useRef } from 'react';

/**
 * Итог действия после перехода на страницу (сообщение над формой): при появлении получает фокус, чтобы программа
 * экранного доступа прочла его, а фокус не оставался в начале страницы. Рамка фокуса как у карточек.
 */
export function FocusNotice({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <div ref={box} tabIndex={-1} data-focus-notice className="rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </div>
  );
}
