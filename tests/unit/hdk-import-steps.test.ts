import { expect, test } from 'vitest';
import { safeParseSolutionDoc, type SolutionDoc } from '@/modules/hdk/doc-schema';
import { stepsFromFirstOrderedList } from '@/modules/hdk/transfer/steps';

// Импорт создаёт статью вида "инструкция", у которой шаг обязателен для публикации (ARTICLE_TYPE_RULES). Первый
// нумерованный список верхнего уровня становится шагами (приёмка KA, решение владельца в 0260). Список с вложенными
// списками или длинными пунктами не трогается: шаг допускает только абзацы и изображения, такой список доработает автор.

type Blocks = SolutionDoc['blocks'];
const p = (text: string, id = `p${text.length}xxxxxxx`) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const item = (...texts: string[]) => ({ type: 'listItem' as const, content: texts.map((t, i) => ({ type: 'paragraph' as const, attrs: { id: `li${i}${t.length}xxxxxx` }, content: [{ type: 'text' as const, text: t }] })) });
const ol = (id: string, items: ReturnType<typeof item>[]) => ({ type: 'orderedList' as const, attrs: { id, start: 1 }, content: items });

test('the first top-level ordered list becomes steps in place, the rest stays', () => {
  const blocks = [
    p('Пересорт исправляется одним документом.', 'intro0001'),
    ol('list00001', [item('Откройте раздел Склад.'), item('Создайте документ пересорта.', 'Укажите оба товара.')]),
    ol('list00002', [item('Второй список остаётся списком.')]),
  ] as unknown as Blocks;
  const out = stepsFromFirstOrderedList(blocks);
  expect(out.map((b) => b.type)).toEqual(['paragraph', 'step', 'step', 'orderedList']);
  const [, first, second] = out as unknown as { type: string; attrs: { id: string }; content: { type: string; content: { text: string }[] }[] }[];
  expect(first!.content.map((c) => c.content[0]!.text)).toEqual(['Откройте раздел Склад.']);
  expect(second!.content.map((c) => c.content[0]!.text)).toEqual(['Создайте документ пересорта.', 'Укажите оба товара.']);
  // У шагов свои устойчивые идентификаторы, разные и допустимые схемой.
  expect(new Set([first!.attrs.id, second!.attrs.id]).size).toBe(2);
  expect(safeParseSolutionDoc({ version: 1, blocks: out }).success).toBe(true);
});

test('a list with nested lists or more than twenty paragraphs in an item is left as a list', () => {
  const nested = [
    { type: 'orderedList', attrs: { id: 'list00003', start: 1 }, content: [{ type: 'listItem', content: [p('Пункт'), { type: 'bulletList', attrs: { id: 'list00004' }, content: [item('Вложенный')] }] }] },
  ] as unknown as Blocks;
  expect(stepsFromFirstOrderedList(nested)).toEqual(nested);
  const long = [ol('list00005', [item(...Array.from({ length: 21 }, (_, i) => `Абзац ${i}`))])] as unknown as Blocks;
  expect(stepsFromFirstOrderedList(long)).toEqual(long);
});

test('a document without an ordered list or with steps already is unchanged', () => {
  const plain = [p('Только текст.')] as unknown as Blocks;
  expect(stepsFromFirstOrderedList(plain)).toEqual(plain);
  const withStep = [{ type: 'step', attrs: { id: 'step00001' }, content: [p('Шаг')] }, ol('list00006', [item('Список')])] as unknown as Blocks;
  expect(stepsFromFirstOrderedList(withStep)).toEqual(withStep);
});

test('a Markdown file with a numbered list goes through the parser and becomes steps', async () => {
  const { parseTransferInput } = await import('@/modules/hdk/transfer/input');
  const markdown = ['# Памятка по пересорту', '', 'Пересорт исправляется одним документом.', '', '## Шаги', '', '1. Откройте раздел Склад.', '2. Создайте документ пересорта.', ''].join('\n');
  const [article] = await parseTransferInput({ filename: 'pamyatka.md', bytes: Buffer.from(markdown, 'utf8') });
  const out = stepsFromFirstOrderedList(article!.document.blocks);
  expect(out.map((b) => b.type)).toEqual(article!.document.blocks.map((b) => (b.type === 'orderedList' ? 'step' : b.type)).flatMap((t) => (t === 'step' ? ['step', 'step'] : [t])));
  expect(out.filter((b) => b.type === 'step')).toHaveLength(2);
});
