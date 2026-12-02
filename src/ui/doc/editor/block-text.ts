import type { Editor, TiptapEditorHTMLElement } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { qualityNodeHash } from '@/modules/hdk/api/quality-hash';

// Блок редактора по устойчивому идентификатору (веха K5, поток В, задача 10; решение 14 плана K5, решение 0242): панель
// "Замечания AI" читает узел абзаца или заголовка, чтобы сравнить его хеш с блоком, который видела модель, вставляет
// новый текст блока, который вернул сервер, и ставит курсор в блок. Экземпляр редактора берётся с его элемента
// (Tiptap кладёт его в свойство editor элемента ProseMirror): сам редактор и его свойства не меняются. Правка идёт
// обычной транзакцией редактора: её сохраняет автосохранение, её можно отменить. Перед вставкой хеш блока сверяется
// ещё раз (решение 0244, U-I1): за время запроса к серверу автор мог изменить блок, и его правка не должна пропасть.

const TEXT_BLOCKS = new Set(['paragraph', 'heading']);

function editorOf(): Editor | null {
  const dom = document.querySelector<TiptapEditorHTMLElement>('.doc-editor');
  const editor = dom?.editor;
  return editor && !editor.isDestroyed ? editor : null;
}

function blockOf(state: EditorState, blockId: string): { node: PmNode; pos: number } | null {
  let found: { node: PmNode; pos: number } | null = null;
  state.doc.descendants((node, pos) => {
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
 * Редактор для "Применить" (решение 0244, U-M3): нет (ещё загружается, версия только для чтения без редактора), только
 * для чтения (черновик держит другой сотрудник) или открыт для правки. Панель называет первые два случая своей фразой,
 * а не "блок изменён".
 */
export function editorStatus(): 'missing' | 'readonly' | 'ready' {
  const editor = editorOf();
  if (!editor) return 'missing';
  return editor.isEditable ? 'ready' : 'readonly';
}

/**
 * Узел абзаца или заголовка в формате документа (как его сохранит редактор), если текст блока можно заменить: редактор
 * есть и открыт для правки, блок найден. Иначе null: панель не отправляет решение, вставить текст было бы некуда.
 */
export function editorBlockJson(blockId: string): unknown {
  const editor = editorOf();
  const found = editor?.isEditable ? blockOf(editor.state, blockId) : null;
  return found ? found.node.toJSON() : null;
}

/**
 * Правка "текст блока целиком заменён простым текстом", если блок сейчас тот, что видела модель (expectedHash). Блока
 * нет, текст пуст или блок изменён: null.
 */
export function replaceBlockTextTr(state: EditorState, blockId: string, text: string, expectedHash: string): Transaction | null {
  if (text === '') return null;
  const found = blockOf(state, blockId);
  if (!found || qualityNodeHash(found.node.toJSON()) !== expectedHash) return null;
  const { node, pos } = found;
  return state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, state.schema.text(text));
}

/** Вставка в открытый редактор; редактор только для чтения, блока нет или он изменён: false. */
export function replaceBlockText(blockId: string, text: string, expectedHash: string): boolean {
  const editor = editorOf();
  if (!editor || !editor.isEditable) return false;
  const tr = replaceBlockTextTr(editor.state, blockId, text, expectedHash);
  if (!tr) return false;
  editor.view.dispatch(tr);
  return true;
}

/** Курсор в начало блока и блок в середину экрана; блока нет: false. */
export function focusEditorBlock(blockId: string): boolean {
  const editor = editorOf();
  const found = editor ? blockOf(editor.state, blockId) : null;
  if (!editor || !found) return false;
  editor.chain().focus().setTextSelection(found.pos + 1).run();
  editor.view.dom.querySelector<HTMLElement>(`[data-id="${CSS.escape(blockId)}"]`)?.scrollIntoView({ block: 'center' });
  return true;
}
