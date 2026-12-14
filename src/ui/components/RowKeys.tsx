'use client';

import { useCallback } from 'react';
import { useHotkey } from '@/ui/hotkeys/bus';
import { linkedRows, rowLink, stepRow, toggleRowCheckbox } from '@/ui/hotkeys/rows';

// J и K по строкам списка, X отмечает строку (план U2, шаг U2-12б; решение 0389, пункт 21). Подключает подвал таблицы
// с подсказками клавиш (TableFooter). Список: таблица, в которой фокус, иначе первая на странице с таким подвалом.
// Enter открывает ссылку строки сам браузер: на ней фокус.

function currentTable(doc: Document): Element | null {
  const frames = [...doc.querySelectorAll('[data-table-frame]')].filter((frame) => frame.querySelector('[data-table-footer][data-keys]'));
  const active = doc.activeElement;
  return frames.find((frame) => active && frame.contains(active)) ?? frames[0] ?? null;
}

export function RowKeys() {
  const move = useCallback((step: 1 | -1): boolean => {
    const table = currentTable(document);
    if (!table) return false;
    const rows = linkedRows(table);
    const active = document.activeElement;
    const at = rows.findIndex((row) => active !== null && row.contains(active));
    const target = rows[stepRow(rows.length, at, step)];
    const link = target ? rowLink(target) : null;
    if (!link) return false;
    link.focus();
    link.scrollIntoView({ block: 'nearest' });
    return true;
  }, []);
  useHotkey('rows.next', useCallback(() => move(1), [move]));
  useHotkey('rows.prev', useCallback(() => move(-1), [move]));
  useHotkey('rows.toggle', useCallback(() => toggleRowCheckbox(document), []));
  return null;
}
