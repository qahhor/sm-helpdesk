import { headingAnchors, headingText } from '@/modules/hdk/api/doc-rules';
import type { Block, SolutionDoc } from '@/modules/hdk/doc-schema';

// Видимые блоки статьи и её оглавление (план IMP2, решение 7). Одна функция на отрисовку (DocView) и оглавление
// (ArticleToc): якоря у них совпадают, потому что строятся по одним и тем же видимым блокам.

/** Оглавление сбоку появляется с этого числа заголовков h2 (находка P2-9 оценки 11.12.2026). */
export const TOC_MIN_HEADINGS = 3;

/**
 * Идентификаторы, уже занятые на странице статьи открытой справки и кабинета: заголовок с таким текстом получает
 * суффикс, а не уводит ссылку в другой блок страницы.
 */
export const PAGE_IDS = ['main', 'reader-summary', 'reader-similar', 'reader-related'] as const;

/** Есть ли в узле что показать: текст не из одних пробелов или изображение. Перенос строки содержимым не считается. */
function hasContent(node: unknown): boolean {
  if (node === null || typeof node !== 'object') return false;
  const { type, text, content } = node as { type?: unknown; text?: unknown; content?: unknown };
  if (type === 'image' || type === 'video' || type === 'articleLink' || type === 'reusableBlock') return true;
  if (type === 'text') return typeof text === 'string' && text.trim() !== '';
  return Array.isArray(content) && content.some(hasContent);
}

/**
 * Блоки без пустых разделов (проверка интерфейса, U27 и F5): заголовок, за которым до следующего заголовка того же или
 * старшего уровня (или до конца документа) нет ни одного блока с содержимым, клиенту не показывается. Автор оставил
 * раздел заготовки пустым; клиент видел бы заголовок без текста. Заготовка (src/modules/hdk/template.ts) кладёт под
 * заголовки пустой абзац и пустой шаг: блоки без текста и изображений содержимым не считаются и тоже не показываются,
 * иначе от пустого шага остался бы один номер.
 */
export function withoutEmptySections(blocks: Block[]): Block[] {
  const filled = blocks.filter((block) => block.type === 'heading' || hasContent(block));
  return filled.filter((block, index) => {
    if (block.type !== 'heading') return true;
    for (const next of filled.slice(index + 1)) {
      if (next.type !== 'heading') return true;
      if (next.attrs.level <= block.attrs.level) return false;
    }
    return false;
  });
}

/** Блоки, которые увидит читатель. */
export function visibleBlocks(doc: SolutionDoc, hideEmptySections: boolean): Block[] {
  return hideEmptySections ? withoutEmptySections(doc.blocks) : doc.blocks;
}

export type OutlineItem = { id: string; anchor: string; text: string; level: 2 | 3 };

/** Заголовки видимых блоков с якорями в порядке документа. */
export function docOutline(doc: SolutionDoc, options: { hideEmptySections: boolean }): OutlineItem[] {
  const blocks = visibleBlocks(doc, options.hideEmptySections);
  const anchors = headingAnchors(blocks, PAGE_IDS);
  return blocks.flatMap((block) => (block.type === 'heading' ? [{ id: block.attrs.id, anchor: anchors.get(block.attrs.id)!, text: headingText(block), level: block.attrs.level }] : []));
}
