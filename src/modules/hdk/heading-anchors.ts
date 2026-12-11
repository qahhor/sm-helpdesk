import type { Block, HeadingNode } from './doc-schema';
import { solutionSlug } from './slug';

// Модуль hdk: якоря заголовков статьи (план IMP2, решение 7; находка P2-9 оценки 11.12.2026). Якорь читаемый: транслит
// текста заголовка той же функцией, что адрес статьи (solutionSlug: кириллица и обе записи узбекской латиницы дают одно
// и то же). Совпадение с уже занятым якорем получает суффикс -2, -3; заголовок без букв и цифр получает прежний
// идентификатор b-{id блока}. Чистая функция без базы: её берут отрисовка (DocView), оглавление и браузер.

/** Видимый текст заголовка: текстовые узлы подряд, перенос строки как пробел. */
export function headingText(node: Pick<HeadingNode, 'content'>): string {
  return (node.content ?? [])
    .map((child) => (child.type === 'text' ? child.text : ' '))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Прежний якорь заголовка (до IMP2): ссылки вида #b-{id} остаются рабочими вторым элементом. */
export const legacyHeadingAnchor = (blockId: string) => `b-${blockId}`;

/**
 * Якоря заголовков документа по идентификатору блока, в порядке документа. reserved: идентификаторы, уже занятые на
 * странице (main, блоки страницы статьи): заголовок с таким текстом получает суффикс.
 */
export function headingAnchors(blocks: readonly Block[], reserved: Iterable<string> = []): Map<string, string> {
  const taken = new Set(reserved);
  const anchors = new Map<string, string>();
  for (const block of blocks) {
    if (block.type !== 'heading') continue;
    const text = headingText(block);
    const slug = solutionSlug(text);
    // solutionSlug отдаёт "solution" для текста без букв и цифр: тогда прежний идентификатор блока.
    const empty = slug === 'solution' && !/solution/i.test(text);
    const base = empty ? legacyHeadingAnchor(block.attrs.id) : slug;
    let anchor = base;
    for (let n = 2; taken.has(anchor); n++) anchor = `${base}-${n}`;
    taken.add(anchor);
    anchors.set(block.attrs.id, anchor);
  }
  return anchors;
}
