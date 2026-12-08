'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect } from 'react';
import { useHotkey } from '@/ui/hotkeys/bus';

// Переход по очереди с клавиатуры (UX-A-01, UX-A-17): стрелки двигают фокус по строкам; на широком экране, где рядом
// со списком помещается обращение, стрелка ещё и открывает его рядом. Нажатие на строку (не на ссылку и не на флажок)
// на широком экране тоже открывает её рядом (решение 0303). F7 обновляет список (UX-S-14).

const rows = () => [...document.querySelectorAll<HTMLAnchorElement>('[data-row-link]')];
/** Помещается ли панель "рядом": метку показывает разметка только на широком экране, а не число в коде. */
const sideBySide = () => document.querySelector<HTMLElement>('[data-preview-slot]')?.offsetParent != null;
/** Нажатие по элементу управления внутри строки работает как обычно: ссылка, флажок, тег. */
const CONTROLS = 'a, button, input, select, textarea, label, summary';

export function QueueKeys() {
  const router = useRouter();
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || target.closest(CONTROLS)) return;
      const link = target.closest('tr[data-number]')?.querySelector<HTMLAnchorElement>('[data-row-link]');
      if (!link?.dataset.preview || !sideBySide()) return;
      router.replace(link.dataset.preview, { scroll: false });
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [router]);
  const move = useCallback(
    (step: 1 | -1) => {
      const list = rows();
      if (list.length === 0) return;
      const at = list.findIndex((link) => link === document.activeElement || link.dataset.open !== undefined);
      const next = list[at === -1 ? (step === 1 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + step))];
      if (!next) return;
      next.focus();
      if (sideBySide() && next.dataset.preview) router.replace(next.dataset.preview, { scroll: false });
    },
    [router],
  );
  useHotkey('list.next', useCallback(() => move(1), [move]));
  useHotkey('list.prev', useCallback(() => move(-1), [move]));
  useHotkey('table.refresh', useCallback(() => router.refresh(), [router]));
  return null;
}
