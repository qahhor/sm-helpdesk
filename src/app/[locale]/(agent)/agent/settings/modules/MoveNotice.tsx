'use client';

import { useEffect } from 'react';

/**
 * Итог шага "Выше" или "Ниже" (план HDR2, 0.1): фокус возвращается на ту же кнопку, чтобы сдвинуть модуль на несколько
 * мест подряд с клавиатуры. На краю списка она недоступна, тогда на обратную. Место называет скрытая строка состояния.
 */
export function MoveNotice({ moduleId, direction, index, text }: { moduleId: string; direction: 'up' | 'down'; index: number; text: string }) {
  useEffect(() => {
    const button = (key: 'up' | 'down') => document.querySelector<HTMLButtonElement>(`[data-move="${moduleId}:${key}"]:not(:disabled)`);
    (button(direction) ?? button(direction === 'up' ? 'down' : 'up'))?.focus();
    // Отметка снимается, как у FocusNotice: перечитанная страница фокус не забирает.
    const url = new URL(window.location.href);
    for (const name of ['done', 'moved', 'to']) url.searchParams.delete(name);
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, [moduleId, direction, index]);
  return <p role="status" className="sr-only">{text}</p>;
}
