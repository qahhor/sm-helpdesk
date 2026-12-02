import type { Editor, TiptapEditorHTMLElement } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';

// Блок редактора по устойчивому идентификатору (веха K5, поток В, задача 10; решение 14 плана K5, решение 0242): панель
// "Замечания AI" читает узел абзаца или заголовка, чтобы сравнить его хеш с блоком, который видела модель, вставляет
// новый текст блока, который вернул сервер, и ставит курсор в блок. Экземпляр редактора берётся с его элемента
// (Tiptap кладёт его в свойство editor элемента ProseMirror): сам редактор и его свойства не меняются. Правка идёт
// обычной транзакцией редактора: её сохраняет автосохранение, её можно отменить.

const TEXT_BLOCKS = new Set(['paragraph', 'heading']);

function editorOf(): Editor | null {
  const dom = document.querySelector<TiptapEditorHTMLElement>('.doc-editor');
  const editor = dom?.editor;
  return editor && !editor.isDestroyed ? editor : null;
}

function blockOf(editor: Editor, blockId: string): { node: PmNode; pos: number } | null {
  let found: { node: PmNode; pos: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (TEXT_BLOCKS.has(node.type.name) && node.attrs.id === blockId) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Узел абзаца или заголовка в формате документа (как его сохранит редактор), если текст блока можно заменить: редактор
 * есть и открыт для правки, блок найден. Иначе null: панель не отправляет решение, вставить текст было бы некуда.
 */
export function editorBlockJson(blockId: string): unknown {
  const editor = editorOf();
  const found = editor?.isEditable ? blockOf(editor, blockId) : null;
  return found ? found.node.toJSON() : null;
}

/** Текст блока целиком заменяется простым текстом; редактор только для чтения или блока нет: false. */
export function replaceBlockText(blockId: string, text: string): boolean {
  const editor = editorOf();
  if (!editor || !editor.isEditable || text === '') return false;
  const found = blockOf(editor, blockId);
  if (!found) return false;
  const { node, pos } = found;
  editor.view.dispatch(editor.state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, editor.schema.text(text)));
  return true;
}

/** Курсор в начало блока и блок в середину экрана; блока нет: false. */
export function focusEditorBlock(blockId: string): boolean {
  const editor = editorOf();
  const found = editor ? blockOf(editor, blockId) : null;
  if (!editor || !found) return false;
  editor.chain().focus().setTextSelection(found.pos + 1).run();
  editor.view.dom.querySelector<HTMLElement>(`[data-id="${CSS.escape(blockId)}"]`)?.scrollIntoView({ block: 'center' });
  return true;
}
