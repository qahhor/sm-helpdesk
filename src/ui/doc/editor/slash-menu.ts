import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';

// Команда "/" (веха K1, задача 1; UX-W-13; план K1, решение 17) своим расширением ProseMirror, без нового пакета.
// "/" в начале пустого абзаца верхнего уровня открывает список блоков; текст после "/" это поиск по названию.
// Стрелки выбирают пункт, Enter и Tab вставляют блок, Escape закрывает список до смены абзаца. Список рисует
// SlashMenu.tsx по состоянию этого модуля; те же блоки есть в панели кнопок.

export type SlashItem = { key: string; label: string; keywords?: string; run: (editor: Editor) => void };

export type SlashState = {
  active: boolean;
  /** Позиция знака "/" и конец запроса: этот текст удаляется перед вставкой блока. */
  from: number;
  to: number;
  query: string;
  index: number;
  /** Начало абзаца, где список закрыли клавишей Escape. */
  dismissed: number | null;
};

type SlashMeta = { type: 'move'; index: number } | { type: 'dismiss' };

const CLOSED: SlashState = { active: false, from: 0, to: 0, query: '', index: 0, dismissed: null };
const QUERY = /^\/([^/]{0,30})$/;

export const slashKey = new PluginKey<SlashState>('slashMenu');

/** Пункты, в названии или ключевых словах которых есть запрос. */
export function filterSlashItems(items: readonly SlashItem[], query: string): SlashItem[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return [...items];
  return items.filter((item) => `${item.label} ${item.keywords ?? ''}`.toLocaleLowerCase().includes(needle));
}

/** Абзац верхнего уровня, весь текст которого "/" и запрос, курсор в конце. */
function match(state: EditorState): { from: number; to: number; query: string } | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if ($from.depth !== 1 || $from.parent.type.name !== 'paragraph') return null;
  const text = $from.parent.textContent;
  const found = QUERY.exec(text);
  if (!found || $from.parentOffset !== text.length) return null;
  return { from: $from.start(), to: $from.pos, query: found[1]! };
}

export function slashMenuPlugin(getItems: () => readonly SlashItem[], run: (item: SlashItem, range: { from: number; to: number }) => void): Plugin<SlashState> {
  return new Plugin<SlashState>({
    key: slashKey,
    state: {
      init: () => CLOSED,
      apply(tr, prev, _old, next) {
        const meta = tr.getMeta(slashKey) as SlashMeta | undefined;
        const found = match(next);
        if (!found) return CLOSED;
        const dismissed = prev.dismissed === null ? null : tr.mapping.map(prev.dismissed);
        if (meta?.type === 'dismiss' || dismissed === found.from) return { ...CLOSED, dismissed: found.from };
        const index = meta?.type === 'move' ? meta.index : prev.active && prev.query === found.query ? prev.index : 0;
        return { active: true, ...found, index, dismissed: null };
      },
    },
    props: {
      handleKeyDown(view, event) {
        const state = slashKey.getState(view.state);
        if (!state?.active) return false;
        const items = filterSlashItems(getItems(), state.query);
        if (event.key === 'Escape') {
          view.dispatch(view.state.tr.setMeta(slashKey, { type: 'dismiss' } satisfies SlashMeta));
          return true;
        }
        if (items.length === 0) return false;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const step = event.key === 'ArrowDown' ? 1 : -1;
          view.dispatch(view.state.tr.setMeta(slashKey, { type: 'move', index: (state.index + step + items.length) % items.length } satisfies SlashMeta));
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          run(items[Math.min(state.index, items.length - 1)]!, { from: state.from, to: state.to });
          return true;
        }
        return false;
      },
    },
  });
}

/** Вставка пункта: текст "/запрос" удаляется, затем блок вставляется на место пустого абзаца. */
export function runSlashItem(editor: Editor, item: SlashItem, range: { from: number; to: number }): void {
  editor.chain().focus().deleteRange(range).run();
  item.run(editor);
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    slashMenu: {
      /** Пункты команды "/": страница меняет их вместе с подписями и выбором блока. */
      setSlashItems: (items: readonly SlashItem[]) => ReturnType;
    };
  }
}

/** Расширение редактора: пункты лежат в хранилище расширения и читаются при каждом нажатии. */
export const SlashMenuExtension = Extension.create<object, { items: readonly SlashItem[] }>({
  name: 'slashMenu',
  addStorage() {
    return { items: [] };
  },
  addCommands() {
    return {
      setSlashItems:
        (items) =>
        () => {
          this.storage.items = items;
          return true;
        },
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      slashMenuPlugin(
        () => this.storage.items,
        (item, range) => runSlashItem(editor, item, range),
      ),
    ];
  },
});
