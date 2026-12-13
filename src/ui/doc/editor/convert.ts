import type { JSONContent } from '@tiptap/core';
import type { SolutionDoc } from '@/modules/hdk/api/doc';

// Хранимый документ решения { version: 1, blocks } и документ редактора { type: 'doc', content } различаются
// только обёрткой: блоки это те же узлы ProseMirror (план M5, задача 1; ТЗ 18.10).

export function toEditorJson(doc: SolutionDoc): JSONContent {
  // У редактора в документе всегда есть хотя бы один блок. Идентификатор пустому абзацу даст расширение.
  return { type: 'doc', content: doc.blocks.length > 0 ? (doc.blocks as JSONContent[]) : [{ type: 'paragraph', attrs: { id: null } }] };
}

/** Документ для сохранения. Не проверен: перед записью и отрисовкой его проверяет схема (parseSolutionDoc). */
export function fromEditorJson(json: JSONContent): { version: 1; blocks: unknown[] } {
  const blocks = (json.content ?? []).map(withoutEmptyCaption);
  // Единственный пустой абзац это пустой документ.
  const empty = blocks.length === 1 && blocks[0]?.type === 'paragraph' && !blocks[0].content?.length;
  return { version: 1, blocks: empty ? [] : blocks };
}

/**
 * Пустая подпись изображения не хранится (веха K1): документы этапа 1 остаются как были. Пустые размеры тоже (план
 * IMP2, решение 8): их ставит сервер из медиатеки, схема документа пустого значения не принимает.
 */
function withoutEmptyCaption(node: JSONContent): JSONContent {
  const out: JSONContent = { ...node };
  if (node.type === 'image' && node.attrs) {
    const attrs = node.attrs;
    const empty = (key: string) => (key === 'caption' && (attrs.caption === null || attrs.caption === '')) || ((key === 'width' || key === 'height') && attrs[key] == null);
    out.attrs = Object.fromEntries(Object.entries(attrs).filter(([key]) => !empty(key)));
  }
  // DOC1-1 (решение 0490): у кода без языка и подписи свойств нет, документы до DOC1 остаются как были.
  if (node.type === 'codeBlock' && node.attrs) {
    const attrs = node.attrs;
    out.attrs = Object.fromEntries(Object.entries(attrs).filter(([key, value]) => !((key === 'language' || key === 'title') && (value === null || value === ''))));
  }
  if (node.content) out.content = node.content.map(withoutEmptyCaption);
  return out;
}
