'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { arrowPlaceIn, arrowsMoveRows } from '@/ui/hotkeys/arrows';
import { stepRow, toggleRowCheckbox } from '@/ui/hotkeys/rows';
import { useHotkey } from '@/ui/hotkeys/bus';

// Переход по очереди с клавиатуры (UX-A-01, UX-A-17): стрелки двигают фокус по строкам; на широком экране, где рядом
// со списком помещается обращение, стрелка ещё и открывает его рядом. Нажатие на строку (не на ссылку и не на флажок)
// на широком экране тоже открывает её рядом (решение 0303). F7 обновляет список (UX-S-14).
// Стрелки работают только когда фокус в списке или на теле страницы без своей прокрутки под указателем (Р-13; план
// UX8, решение 5; src/ui/hotkeys/arrows.ts): с фокусом на колонке очередей, отборе или панели рядом страница
// прокручивается стрелками, как обычно. J и K (план U2, шаг U2-12б; решение 0389, пункт 21) ведут строки так же, но
// ничего не открывают рядом: буквы не мешают прокрутке, поэтому работают при любом фокусе вне полей ввода. X отмечает
// строку для массовых действий.

const rows = () => [...document.querySelectorAll<HTMLAnchorElement>('[data-row-link]')];
/** Помещается ли панель "рядом": метку показывает разметка только на широком экране, а не число в коде. */
const sideBySide = () => document.querySelector<HTMLElement>('[data-preview-slot]')?.offsetParent != null;
/** Нажатие по элементу управления внутри строки работает как обычно: ссылка, флажок, тег. */
const CONTROLS = 'a, button, input, select, textarea, label, summary';

export function QueueKeys() {
  const router = useRouter();
  const pointer = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    return () => document.removeEventListener('pointermove', onMove);
  }, []);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || target.closest(CONTROLS)) return;
      const link = target.closest('tr[data-number]')?.querySelector<HTMLAnchorElement>('[data-row-link]');
      if (!link?.dataset.preview || !document.getSelection()?.isCollapsed) return;
      if (target.closest('td')?.querySelector('input[type="checkbox"]')) return;
      // Номер открывает полную карточку. Остальная строка использует тот же краткий вид, что и кнопка с глазом.
      if (sideBySide()) router.replace(link.dataset.preview, { scroll: false });
      else link.closest('tr')?.querySelector<HTMLAnchorElement>('[data-peek]')?.click();
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [router]);
  const move = useCallback(
    (step: 1 | -1, letter = false): boolean => {
      const list = rows();
      if (list.length === 0) return false;
      if (!letter && !arrowsMoveRows(arrowPlaceIn(document, document.querySelector('[data-queue-table], [data-dialog-list]'), pointer.current))) return false;
      const at = list.findIndex((link) => link === document.activeElement || link.dataset.open !== undefined);
      const next = list[stepRow(list.length, at, step)];
      if (!next) return false;
      next.focus();
      if (letter) next.scrollIntoView({ block: 'nearest' });
      else if (sideBySide() && next.dataset.preview) router.replace(next.dataset.preview, { scroll: false });
      return true;
    },
    [router],
  );
  useHotkey('list.next', useCallback(() => move(1), [move]));
  useHotkey('list.prev', useCallback(() => move(-1), [move]));
  useHotkey('rows.next', useCallback(() => move(1, true), [move]));
  useHotkey('rows.prev', useCallback(() => move(-1, true), [move]));
  useHotkey('rows.toggle', useCallback(() => toggleRowCheckbox(document), []));
  useHotkey('table.refresh', useCallback(() => router.refresh(), [router]));
  return null;
}
