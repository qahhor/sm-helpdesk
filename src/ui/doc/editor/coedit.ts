import { Extension, type Editor, type JSONContent } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

// Правка статьи вдвоём в редакторе (план EXT1-4, шаг 4c, KX-5; решение 0346). Блоки верхнего уровня, занятые другими
// авторами, подсвечены с подписью "Правит {имя}" (стиль из атрибута, editor.css) и не меняются: транзакция, задевшая
// такой блок, отклоняется. Чужие сохранённые правки приходят документом и встают без записи в историю отмены, курсор
// остаётся в своём блоке.

/** Метка транзакции с чужими правками: не пишется в историю и не считается правкой автора. */
export const REMOTE_META = 'coeditRemote';

export const busyKey = new PluginKey<ReadonlyMap<string, string>>('solutionBusyBlocks');

/** Диапазоны занятых блоков верхнего уровня в документе состояния. */
function busyRanges(state: EditorState, busy: ReadonlyMap<string, string>): { from: number; to: number; id: string; name: string }[] {
  const out: { from: number; to: number; id: string; name: string }[] = [];
  if (busy.size === 0) return out;
  state.doc.forEach((node, offset) => {
    const id = node.attrs.id;
    if (typeof id === 'string' && busy.has(id)) out.push({ from: offset, to: offset + node.nodeSize, id, name: busy.get(id)! });
  });
  return out;
}

/** Транзакция меняет занятый блок: шаги переводятся в координаты исходного документа. */
function touchesBusy(tr: Transaction, ranges: { from: number; to: number }[]): boolean {
  for (let i = 0; i < tr.steps.length; i++) {
    const back = tr.mapping.slice(0, i).invert();
    let hit = false;
    tr.steps[i]!.getMap().forEach((oldStart, oldEnd) => {
      const from = back.map(oldStart, -1);
      const to = back.map(oldEnd, 1);
      // Вставка ровно на границе блока его не меняет; правка внутри или замена через границу меняет.
      if (ranges.some((range) => (from < range.to && to > range.from && !(from === to && (from === range.from || from === range.to))))) hit = true;
    });
    if (hit) return true;
  }
  return false;
}

export const BusyBlocks = Extension.create({
  name: 'solutionBusyBlocks',
  addProseMirrorPlugins() {
    return [
      new Plugin<ReadonlyMap<string, string>>({
        key: busyKey,
        state: {
          init: () => new Map(),
          apply: (tr, value) => (tr.getMeta(busyKey) as ReadonlyMap<string, string> | undefined) ?? value,
        },
        filterTransaction(tr, state) {
          if (!tr.docChanged || tr.getMeta(REMOTE_META)) return true;
          const busy = busyKey.getState(state);
          return !busy || busy.size === 0 || !touchesBusy(tr, busyRanges(state, busy));
        },
        props: {
          decorations(state: EditorState) {
            const busy = busyKey.getState(state);
            if (!busy || busy.size === 0) return null;
            return DecorationSet.create(
              state.doc,
              busyRanges(state, busy).map((range) => Decoration.node(range.from, range.to, { class: 'doc-block-busy', 'data-busy-by': range.name })),
            );
          },
        },
      }),
    ];
  },
});

/** Занятые другими блоки: идентификатор блока и подпись "Правит {имя}". */
export function setBusyBlocks(editor: Editor, busy: ReadonlyMap<string, string>): void {
  if (editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(busyKey, busy).setMeta('addToHistory', false));
}

/** Идентификатор блока верхнего уровня, в котором стоит курсор; null: курсор вне блока с идентификатором. */
export function currentTopBlockId(state: EditorState): string | null {
  const { $head } = state.selection;
  if ($head.depth < 1) return null;
  const id = $head.node(1).attrs.id;
  return typeof id === 'string' ? id : null;
}

/**
 * Документ с чужими правками вместо текущего: без истории отмены, с меткой REMOTE_META. Курсор остаётся в своём блоке
 * на том же месте от его начала (блок исчез: ближайшее место).
 */
export function replaceDocRemote(editor: Editor, blocks: JSONContent[]): void {
  if (editor.isDestroyed) return;
  const { state } = editor;
  const anchorId = currentTopBlockId(state);
  let offsetInBlock = 0;
  if (anchorId) {
    state.doc.forEach((node, offset) => {
      if (node.attrs.id === anchorId) offsetInBlock = state.selection.head - offset;
    });
  }
  const doc = state.schema.nodeFromJSON({ type: 'doc', content: blocks.length > 0 ? blocks : [{ type: 'paragraph' }] });
  const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content).setMeta(REMOTE_META, true).setMeta('addToHistory', false);
  let target = Math.min(state.selection.head, tr.doc.content.size);
  if (anchorId) {
    tr.doc.forEach((node, offset) => {
      if (node.attrs.id === anchorId) target = offset + Math.min(offsetInBlock, node.nodeSize - 1);
    });
  }
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(0, Math.min(target, tr.doc.content.size)))));
  editor.view.dispatch(tr);
}
