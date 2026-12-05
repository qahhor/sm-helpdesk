import { randomBytes } from 'node:crypto';
import type { SolutionDoc } from '../doc-schema';

// Шаги в импорте (приёмка KA, решение владельца в 0260). Импорт создаёт статью вида "инструкция", у которой шаг
// обязателен для публикации (ARTICLE_TYPE_RULES), а в источниках (Markdown, Notion, DOCX, страницы сайта) шаги записаны
// нумерованным списком. Первый нумерованный список верхнего уровня становится шагами на своём месте: каждый пункт
// одним шагом с теми же абзацами. Шаг допускает только абзацы и изображения (не больше 20 узлов), поэтому список с
// вложенными списками или длинными пунктами остаётся списком, его доработает автор. Документ, где шаги уже есть, не
// меняется.

type Block = SolutionDoc['blocks'][number];
const STEP_CONTENT_MAX = 20;

const newId = () => randomBytes(12).toString('base64url');

export function stepsFromFirstOrderedList(blocks: readonly Block[]): Block[] {
  if (blocks.some((block) => block.type === 'step')) return [...blocks];
  const index = blocks.findIndex((block) => block.type === 'orderedList');
  if (index < 0) return [...blocks];
  const list = blocks[index]!;
  if (list.type !== 'orderedList') return [...blocks];
  const convertible = list.content.every((item) => item.content.length <= STEP_CONTENT_MAX && item.content.every((child) => child.type === 'paragraph'));
  if (!convertible) return [...blocks];
  const steps = list.content.map((item) => ({ type: 'step', attrs: { id: newId() }, content: item.content }) as unknown as Block);
  return [...blocks.slice(0, index), ...steps, ...blocks.slice(index + 1)];
}
