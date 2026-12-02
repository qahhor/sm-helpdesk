import { expect, test } from 'vitest';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import type { GlossaryTerm } from '@/modules/hdk/glossary-match';
import { textSegments } from '@/modules/hdk/translation';
import { glossaryForSegments, glossaryMismatches } from '@/modules/hdk/translation-glossary';

// Глоссарий во входе перевода и сверка терминов после перевода (веха K5, задача 4; KB-40, SK3 шаг 2; решение 6 плана
// K5). В пары идут только термины, найденные в кусках оригинала, без пояснений; термин в коде и в адресе не идёт.

const term = (termId: string, ru: string, uz: string, extra: Partial<GlossaryTerm> = {}): GlossaryTerm => ({
  termId,
  terms: { ru, uz, en: `${ru}-en` },
  allowed: {},
  forbidden: { uz: [`${uz}-eski`] },
  note: 'Пояснение только для сотрудников',
  ...extra,
});
const TERMS = [
  term('t-order', 'заказ', 'buyurtma', { allowed: { ru: ['заказ клиента'] }, forbidden: { ru: ['заявка'], uz: ['zakaz'] } }),
  term('t-shipment', 'отгрузка', 'jo‘natma'),
  term('t-unused', 'касса', 'kassa'),
  term('t-code', 'склад', 'ombor'),
];
const p = (id: string, ...content: object[]) => ({ type: 'paragraph', attrs: { id }, content });
const t = (text: string, marks?: object[]) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const doc = (...blocks: object[]) => ({ version: 1, blocks }) as unknown as SolutionDoc;

const SOURCE = doc(
  p('p000000001', t('Создайте заказ и проверьте отгрузку')),
  p('p000000002', t('Таблица '), t('склад', [{ type: 'code' }]), t(' и адрес https://smartup.uz/kassa')),
  { type: 'codeBlock', attrs: { id: 'c000000001' }, content: [{ type: 'text', text: 'select * from касса' }] },
);

test('в пары идут только термины, найденные в кусках оригинала, с запрещёнными вариантами языка перевода и без пояснений', () => {
  const pairs = glossaryForSegments(textSegments(SOURCE), 'ru', 'uz', TERMS);
  expect(pairs).toEqual([
    { from: 'заказ', to: 'buyurtma', avoid: ['zakaz'] },
    { from: 'отгрузка', to: 'jo‘natma', avoid: ['jo‘natma-eski'] },
  ]);
  expect(JSON.stringify(pairs)).not.toContain('Пояснение');
});

test('термин в коде, в блоке кода и в адресе в пары не идёт; запрещённый вариант оригинала тоже находит термин', () => {
  const pairs = glossaryForSegments(textSegments(SOURCE), 'ru', 'uz', TERMS);
  expect(pairs.map((pair) => pair.from)).not.toContain('склад');
  expect(pairs.map((pair) => pair.from)).not.toContain('касса');
  expect(glossaryForSegments([{ id: 'title', text: 'Новая заявка клиента' }], 'ru', 'uz', TERMS).map((pair) => pair.from)).toEqual(['заказ']);
  // Термина без перевода на язык перевода в парах нет.
  expect(glossaryForSegments([{ id: 'title', text: 'Новый заказ' }], 'ru', 'uz', [term('t-ru', 'заказ', '')])).toEqual([]);
});

test('не больше 40 пар', () => {
  const many = Array.from({ length: 60 }, (_, i) => term(`t${i}`, `термин${'а'.repeat(i % 3)}${i}`, `atama${i}`));
  const text = many.map((item) => item.terms.ru).join(' ');
  expect(glossaryForSegments([{ id: 'p.0', text }], 'ru', 'uz', many)).toHaveLength(40);
});

test('сверка: блок с термином в оригинале и без термина языка перевода даёт предупреждение у блока', () => {
  const good = doc(p('p000000001', t('Buyurtmani yarating va jo‘natmani tekshiring')), SOURCE.blocks[1], SOURCE.blocks[2]);
  expect(glossaryMismatches(SOURCE, good, 'ru', 'uz', TERMS)).toEqual([]);
  const bad = doc(p('p000000001', t('Zakaz yarating va jo‘natmani tekshiring')), SOURCE.blocks[1], SOURCE.blocks[2]);
  expect(glossaryMismatches(SOURCE, bad, 'ru', 'uz', TERMS)).toEqual([{ blockId: 'p000000001', termId: 't-order' }]);
  // Термин в коде оригинала сверку не запускает; блока нет в переводе: сверять нечего.
  expect(glossaryMismatches(SOURCE, doc(bad.blocks[0]), 'ru', 'uz', TERMS)).toEqual([{ blockId: 'p000000001', termId: 't-order' }]);
});
