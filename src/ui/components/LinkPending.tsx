'use client';

import { useLinkStatus } from 'next/link';
import { clsx as cn } from 'clsx';

// Отклик ссылки, пока страница по ней открывается (решение 0470). У страницы обращения клиента нет скелетона загрузки:
// он уходил в оболочке первой загрузки и задерживал главное содержимое до конца скриптов. Вместо него нажатая строка
// показывает полосу внизу. Полоса есть в разметке всегда и меняет только прозрачность, поэтому вёрстка не сдвигается.
// Ставится внутрь ссылки (Link) с классом relative; вне ссылки ожидания не бывает.

export function LinkPendingView({ pending }: { pending: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-link-pending={pending ? 'pending' : 'idle'}
      className={cn('pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-primary motion-safe:transition-opacity', pending ? 'opacity-100 motion-safe:animate-pulse' : 'opacity-0')}
    />
  );
}

export function LinkPending() {
  const { pending } = useLinkStatus();
  return <LinkPendingView pending={pending} />;
}
