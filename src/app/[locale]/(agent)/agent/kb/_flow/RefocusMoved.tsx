'use client';

import { useEffect } from 'react';

/**
 * После перестановки фокус остаётся на строке (план HDK3, Ж3; HDK2 У21): на той же кнопке, а если строка дошла до края и
 * кнопка выключена, на первой действующей кнопке строки. Кнопки помечает data-move="<строка>:<действие>". Итог
 * читается как описание кнопки (aria-describedby), поэтому сообщение фокус не забирает. Отметки итога снимаются с адреса.
 */
export function RefocusMoved({ row, action, dropParams }: { row: string; action: string; dropParams: readonly string[] }) {
  const drop = dropParams.join(',');
  useEffect(() => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('button[data-move]')].filter((button) => button.dataset.move?.startsWith(`${row}:`) && !button.disabled);
    (buttons.find((button) => button.dataset.move === `${row}:${action}`) ?? buttons[0])?.focus();
    const url = new URL(window.location.href);
    for (const name of drop.split(',')) url.searchParams.delete(name);
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, [row, action, drop]);
  return null;
}
