import { expect, test } from 'vitest';
import { solutionBodyText } from '@/modules/hdk/checks';
import type { Block, SolutionDoc } from '@/modules/hdk/doc-schema';
import { PART_SPLIT_MIN_CHARS, partsHash, splitParts } from '@/modules/hdk/parts';

// Части статьи для индекса (веха K4, задача 1; KB-07, ТЗ 18.8; решение 2 плана K4). Короткая статья и статья без
// заголовков остаются одной записью; длинная делится на часть 0 ("Коротко" и текст до первого заголовка) и по части на
// раздел верхнего из встречающихся уровней заголовков. Каждый блок верхнего уровня ровно в одной части.

let serial = 0;
const id = () => `prt${String(++serial).padStart(9, '0')}`;
const p = (text: string, blockId = id()): Block => ({ type: 'paragraph', attrs: { id: blockId }, content: [{ type: 'text', text }] });
const h = (level: 2 | 3, text: string, blockId = id()): Block => ({ type: 'heading', attrs: { id: blockId, level }, content: [{ type: 'text', text }] });
const doc = (blocks: Block[]): SolutionDoc => ({ version: 1, blocks });
const long = (word: string) => Array.from({ length: 250 }, () => word).join(' ');
const topIds = (d: SolutionDoc) => d.blocks.map((block) => block.attrs.id);

test('короткая статья с заголовками остаётся одной записью с частью 0 и всеми блоками', () => {
  const d = doc([p('Заказ не сохраняется.'), h(2, 'Что сделать'), p('Откройте Склад.')]);
  expect(solutionBodyText(d).length).toBeLessThan(PART_SPLIT_MIN_CHARS);
  const parts = splitParts({ title: 'Заказ не сохраняется', summary: 'Проверьте остаток.', doc: d });
  // Текст одной записи равен тексту копии для читателей: прежние строки индекса этапа 1 не меняются.
  expect(parts).toEqual([{ part: 0, heading: null, blockIds: topIds(d), text: solutionBodyText(d) }]);
});

test('длинная статья без заголовков остаётся одной записью', () => {
  const d = doc([p(long('остаток')), p(long('накладная'))]);
  expect(solutionBodyText(d).length).toBeGreaterThan(PART_SPLIT_MIN_CHARS);
  const parts = splitParts({ title: 'Длинная', summary: '', doc: d });
  expect(parts).toHaveLength(1);
  expect(parts[0]).toMatchObject({ part: 0, heading: null, blockIds: topIds(d) });
});

test('длинная статья: часть 0 с "Коротко" и вступлением, дальше по части на раздел', () => {
  const lead = p('Вступление перед первым разделом.');
  const first = [h(2, 'Приход товара'), p(long('приход')), h(3, 'Подраздел прихода'), p('Текст подраздела.')];
  const second = [h(2, 'Возврат товара'), p(long('возврат'))];
  const d = doc([lead, ...first, ...second]);
  const parts = splitParts({ title: 'Склад', summary: 'Ответ коротко.', doc: d });
  expect(parts.map((x) => [x.part, x.heading])).toEqual([
    [0, null],
    [1, 'Приход товара'],
    [2, 'Возврат товара'],
  ]);
  expect(parts[0]!.blockIds).toEqual([lead.attrs.id]);
  expect(parts[0]!.text).toBe('Ответ коротко.\nВступление перед первым разделом.');
  // Заголовок нижнего уровня раздел не начинает: он остаётся внутри своего раздела.
  expect(parts[1]!.blockIds).toEqual(first.map((block) => block.attrs.id));
  expect(parts[1]!.text.startsWith('Приход товара\n')).toBe(true);
  expect(parts[1]!.text).toContain('Подраздел прихода');
  expect(parts[2]!.blockIds).toEqual(second.map((block) => block.attrs.id));
});

test('каждый блок верхнего уровня ровно в одной части, порядок документа сохранён', () => {
  const d = doc([p('Начало.'), h(3, 'Первый'), p(long('первый')), h(3, 'Второй'), p(long('второй')), h(3, 'Третий'), p('Конец.')]);
  const parts = splitParts({ title: 'Статья', summary: '', doc: d });
  // Заголовков уровня 2 нет: разделы идут по уровню 3, верхнему из встречающихся.
  expect(parts.map((x) => x.heading)).toEqual([null, 'Первый', 'Второй', 'Третий']);
  expect(parts.flatMap((x) => x.blockIds)).toEqual(topIds(d));
  expect(parts.map((x) => x.part)).toEqual([0, 1, 2, 3]);
});

test('статья начинается с заголовка: часть 0 без блоков, только "Коротко"', () => {
  const d = doc([h(2, 'Раздел'), p(long('текст')), h(2, 'Ещё раздел'), p(long('ещё'))]);
  const parts = splitParts({ title: 'Статья', summary: 'Коротко о статье.', doc: d });
  expect(parts[0]).toEqual({ part: 0, heading: null, blockIds: [], text: 'Коротко о статье.' });
  expect(parts).toHaveLength(3);
});

test('повторно используемый блок уже подставлен: его блоки входят в часть своего раздела своим текстом', () => {
  // Копия для читателей несёт блоки опубликованной версии блока с выведенными идентификаторами (шаг reusableCopyStep).
  const substituted = [p(long('гарантия'), 'rAbCdEfGhIjKlMnOpQrSt'), p('Срок гарантии 12 месяцев.', 'rZyXwVuTsRqPoNmLkJiHg')];
  const d = doc([h(2, 'Условия'), ...substituted, h(2, 'Контакты'), p(long('контакт'))]);
  const parts = splitParts({ title: 'Гарантия', summary: '', doc: d });
  expect(parts[1]!.blockIds).toEqual([d.blocks[0]!.attrs.id, 'rAbCdEfGhIjKlMnOpQrSt', 'rZyXwVuTsRqPoNmLkJiHg']);
  expect(parts[1]!.text).toContain('Срок гарантии 12 месяцев.');
  // Неподставленный узел блока текста не имеет и части не ломает.
  const raw = doc([h(2, 'Условия'), { type: 'reusableBlock', attrs: { id: id(), blockId: '0190a0b0-0000-7000-8000-000000000001' } }, p(long('текст')), h(2, 'Дальше'), p(long('дальше'))]);
  expect(splitParts({ title: 'Гарантия', summary: '', doc: raw })[1]!.blockIds).toHaveLength(3);
});

test('partsHash: меняется от текста, заголовка раздела и состава блоков, не зависит от повторного разбора', () => {
  const blocks = [h(2, 'Раздел'), p(long('текст')), h(2, 'Второй'), p(long('второй'))];
  const base = partsHash(splitParts({ title: 'Статья', summary: 'Коротко.', doc: doc(blocks) }));
  expect(base).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(partsHash(splitParts({ title: 'Статья', summary: 'Коротко.', doc: doc(blocks) }))).toBe(base);
  expect(partsHash(splitParts({ title: 'Статья', summary: 'Иначе.', doc: doc(blocks) }))).not.toBe(base);
  expect(partsHash(splitParts({ title: 'Статья', summary: 'Коротко.', doc: doc([...blocks, p('Ещё абзац.')]) }))).not.toBe(base);
  expect(partsHash(splitParts({ title: 'Статья', summary: 'Коротко.', doc: doc([h(2, 'Иной раздел'), ...blocks.slice(1)]) }))).not.toBe(base);
});
