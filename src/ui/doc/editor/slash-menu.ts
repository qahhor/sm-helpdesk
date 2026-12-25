import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

// Команда "/" (веха K1, задача 1; UX-W-13; план K1, решение 17) своим расширением ProseMirror, без нового пакета.
// "/" в конце любого абзаца открывает список блоков (план HDK3, А4; прежде только в пустом абзаце верхнего уровня): в
// начале абзаца или после пробела, в том числе внутри шага, списка и вкладки. Текст после "/" это поиск по названию.
// Блок, который здесь не помещается (таблица внутри шага), встаёт после блока верхнего уровня (placeSlashItem).
// Стрелки выбирают пункт, Enter и Tab вставляют блок, Escape закрывает список до смены абзаца. Список рисует
// SlashMenu.tsx по состоянию этого модуля; те же блоки есть в панели кнопок.

export type SlashItem = {
  key: string;
  label: string;
  keywords?: string;
  /** Узел документа, который вставляет пункт: по нему решается, помещается ли блок на место курсора. */
  node?: string;
  run: (editor: Editor) => void;
};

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
const QUERY = /(^|\s)\/([^/]{0,30})$/;
/** Эти блоки друг в друга не вкладываются (решение 0345). */
const CONTAINERS = ['details', 'tabs', 'columns'];

export const slashKey = new PluginKey<SlashState>('slashMenu');

/** Пункты, в названии или ключевых словах которых есть запрос. */
export function filterSlashItems(items: readonly SlashItem[], query: string): SlashItem[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return [...items];
  return items.filter((item) => `${item.label} ${item.keywords ?? ''}`.toLocaleLowerCase().includes(needle));
}

/**
 * Абзац, который кончается на "/" и запрос, курсор в конце. После текста список открыт, только пока запрос что-то
 * находит: дробь "1 / 2" и "цена /за шт" остаются текстом.
 */
function match(state: EditorState, items: readonly SlashItem[]): { from: number; to: number; query: string } | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if ($from.parent.type.name !== 'paragraph' || $from.parentOffset !== $from.parent.content.size) return null;
  // Перенос строки внутри абзаца занимает одну позицию, как и знак: смещения текста и документа совпадают.
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, '\n');
  const found = QUERY.exec(text);
  if (!found) return null;
  const query = found[2]!;
  const at = found.index + found[1]!.length;
  if (at > 0 && query !== '' && (query.startsWith(' ') || filterSlashItems(items, query).length === 0)) return null;
  return { from: $from.start() + at, to: $from.pos, query };
}

export function slashMenuPlugin(getItems: () => readonly SlashItem[], run: (item: SlashItem, range: { from: number; to: number }) => void): Plugin<SlashState> {
  return new Plugin<SlashState>({
    key: slashKey,
    state: {
      init: () => CLOSED,
      apply(tr, prev, _old, next) {
        const meta = tr.getMeta(slashKey) as SlashMeta | undefined;
        const found = match(next, getItems());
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

/** Помещается ли блок на место пустого абзаца с курсором или сразу после него. */
function fits(state: EditorState, name: string): boolean {
  const { $from } = state.selection;
  const type = state.schema.nodes[name];
  if (!type) return true;
  if (CONTAINERS.includes(name)) for (let depth = $from.depth; depth > 0; depth--) if (CONTAINERS.includes($from.node(depth).type.name)) return false;
  const parent = $from.node(-1);
  const index = $from.index(-1);
  return parent.canReplaceWith(index, index + 1, type) || parent.canReplaceWith(index + 1, index + 1, type);
}

/**
 * Готовит место для блока, когда текст "/запрос" уже удалён. null: блок встаёт на место пустого абзаца. Иначе
 * курсор переходит в новый пустой абзац: под текстом абзаца, а если блок сюда не помещается, после блока верхнего уровня.
 */
export function placeSlashItem(state: EditorState, name: string | undefined): Transaction | null {
  const { $from } = state.selection;
  const empty = $from.parent.content.size === 0;
  const here = !name || fits(state, name);
  if (empty && here) return null;
  const paragraph = state.schema.nodes.paragraph!;
  const tr = state.tr;
  let at = here ? $from.after() : $from.after(1);
  if (!here && empty && $from.depth > 1) {
    const parent = $from.node(-1);
    const index = $from.index(-1);
    // Пустой абзац от "/" не остаётся, если блок обходится без него.
    if (parent.canReplace(index, index + 1)) {
      tr.delete($from.before(), $from.after());
      at = tr.mapping.map(at);
    }
  }
  tr.insert(at, paragraph.create());
  return tr.setSelection(TextSelection.create(tr.doc, at + 1));
}

/** Вставка пункта: текст "/запрос" удаляется, находится место блока, затем блок вставляется. */
export function runSlashItem(editor: Editor, item: SlashItem, range: { from: number; to: number }): void {
  editor.chain().focus().deleteRange(range).run();
  const place = placeSlashItem(editor.state, item.node);
  if (place) editor.view.dispatch(place);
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
