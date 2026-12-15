'use client';

import { useEditorState, type Editor } from '@tiptap/react';
import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { cn } from '@/ui/cn';
import type { EditorBlockLabels } from './block-labels';
import { filterSlashItems, runSlashItem, slashKey, type SlashItem } from './slash-menu';

// Список команды "/" (веха K1, задача 1; UX-W-13). Состояние держит расширение slash-menu.ts, здесь только показ:
// список с ролью listbox под курсором, выбранный пункт объявляется через aria-activedescendant поля редактора, фокус
// остаётся в тексте. Мышью пункт выбирается нажатием; клавиатурой стрелками, Enter и Escape (обрабатывает расширение).
// Положение задаётся свойствами стиля через CSSOM после отрисовки: атрибут style в разметке запрещает CSP.

export function SlashMenu({ editor, items, labels }: { editor: Editor; items: readonly SlashItem[]; labels: EditorBlockLabels }) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const slash = slashKey.getState(e.state);
      return slash?.active ? { from: slash.from, to: slash.to, query: slash.query, index: slash.index } : null;
    },
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const shown = state ? filterSlashItems(items, state.query) : [];
  const active = state && shown.length > 0 ? Math.min(state.index, shown.length - 1) : -1;
  const optionId = (index: number) => `${id}-option-${index}`;

  // Поле редактора сообщает экранному чтению про открытый список и выбранный пункт.
  useEffect(() => {
    const dom = editor.view.dom;
    if (state) {
      dom.setAttribute('aria-controls', `${id}-list`);
      if (active >= 0) dom.setAttribute('aria-activedescendant', optionId(active));
      else dom.removeAttribute('aria-activedescendant');
    } else {
      dom.removeAttribute('aria-controls');
      dom.removeAttribute('aria-activedescendant');
    }
  });

  useLayoutEffect(() => {
    const element = list.current;
    if (!element || !state || editor.isDestroyed) return;
    const container = element.offsetParent?.getBoundingClientRect();
    const at = editor.view.coordsAtPos(state.from);
    element.style.top = `${at.bottom - (container?.top ?? 0)}px`;
    element.style.left = `${at.left - (container?.left ?? 0)}px`;
  });

  if (!state) return null;
  return (
    <ul
      ref={list}
      id={`${id}-list`}
      role="listbox"
      aria-label={labels.slashMenu}
      data-testid="slash-menu"
      className="absolute z-editor-menu flex max-h-sheet min-w-48 flex-col overflow-y-auto rounded-control border border-border bg-popover p-1 text-popover-foreground shadow-card"
    >
      {shown.length === 0 && (
        <li role="option" aria-selected="false" aria-disabled="true" className="flex min-h-control items-center px-3 text-muted-foreground">
          {labels.slashEmpty}
        </li>
      )}
      {shown.map((item, index) => (
        <li
          key={item.key}
          id={optionId(index)}
          role="option"
          aria-selected={index === active}
          data-key={item.key}
          onMouseDown={(event) => {
            event.preventDefault();
            runSlashItem(editor, item, { from: state.from, to: state.to });
          }}
          className={cn('flex min-h-control cursor-pointer items-center rounded-control px-3', index === active && 'bg-accent text-accent-foreground')}
        >
          {item.label}
        </li>
      ))}
    </ul>
  );
}
