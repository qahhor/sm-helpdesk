import { z } from 'zod';
import { BLOCK_ID, FILE_ID } from './doc-rules';

// Узел повторно используемого блока в документе статьи (веха K1, задача 6; ТЗ 18.10, строка 4736; решение 2 плана K1:
// reusableBlock { id, blockId }). Поток Г задал узел здесь, в своём файле: схема документа (doc-schema.ts) подключает
// его одной строкой в перечень блоков, редактор (src/ui/doc/editor/reusable-block.ts) узлом Tiptap, который поток А
// подключает в extensions.ts. Содержимого у узла нет: текст опубликованной версии блока на языке копии подставляет
// публикация (core/published-copy-steps/reusable.ts), читатели видят только подставленный текст.

export const REUSABLE_BLOCK_NODE = 'reusableBlock' as const;

export const reusableBlockNode = z.strictObject({
  type: z.literal(REUSABLE_BLOCK_NODE),
  attrs: z.strictObject({ id: z.string().regex(BLOCK_ID), blockId: z.string().regex(FILE_ID, 'идентификатор блока') }),
});

export type ReusableBlockNode = z.infer<typeof reusableBlockNode>;

/** Идентификаторы блоков документа без повторов, строчными, в порядке появления (узлы только верхнего уровня). */
export function collectReusableBlockIds(doc: { blocks: readonly { type: string; attrs?: unknown }[] }): string[] {
  const ids = new Set<string>();
  for (const block of doc.blocks) if (block.type === REUSABLE_BLOCK_NODE) ids.add((block as ReusableBlockNode).attrs.blockId.toLowerCase());
  return [...ids];
}
