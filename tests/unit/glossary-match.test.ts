import { expect, test } from 'vitest';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { type GlossaryTerm, glossaryInDoc, matchGlossary } from '@/modules/hdk/glossary-match';

// Совпадение с глоссарием статей (веха K5, задача 0; решение 9 плана K5). Одна чистая функция для подсветки в
// редакторе (поток Б), глоссария во входе перевода (поток А) и замечаний "термин" проверки качества (поток В).

const term = (termId: string, terms: GlossaryTerm['terms'], forbidden: GlossaryTerm['forbidden'], allowed: GlossaryTerm['allowed'] = {}): GlossaryTerm => ({ termId, terms, allowed, forbidden, note: null });

const ORDER = term('t-order', { ru: 'заказ', uz: 'buyurtma', en: 'order' }, { ru: ['заявка'], uz: ['zayavka'], en: ['request'] }, { ru: ['заявка на доработку'] });
const REQUEST = term('t-request', { ru: 'обращение', uz: "so'rov" }, { ru: ['тикет'], uz: ['tiket', "so'rovnoma"] });
const TERMS = [ORDER, REQUEST];

const found = (text: string, locale: 'ru' | 'uz' | 'en' = 'ru') => matchGlossary(text, locale, TERMS).map((hit) => ({ found: hit.found, replacement: hit.replacement, termId: hit.termId }));

test('точная форма запрещённого варианта находится с заменой и границами в тексте', () => {
  const text = 'Создайте заявка в разделе';
  const [hit, ...rest] = matchGlossary(text, 'ru', TERMS);
  expect(rest).toEqual([]);
  expect(hit).toEqual({ start: 9, end: 15, termId: 't-order', found: 'заявка', replacement: 'заказ' });
  expect(text.slice(hit!.start, hit!.end)).toBe('заявка');
});

test('форма с окончанием находится без замены одним нажатием', () => {
  expect(found('Откройте заявку и проверьте заявки')).toEqual([
    { found: 'заявку', replacement: null, termId: 't-order' },
    { found: 'заявки', replacement: null, termId: 't-order' },
  ]);
});

test('регистр не важен для поиска, первая буква замены повторяет найденную', () => {
  expect(found('Заявка создана. ЗАЯВКА тоже.')).toEqual([
    { found: 'Заявка', replacement: 'Заказ', termId: 't-order' },
    { found: 'ЗАЯВКА', replacement: 'Заказ', termId: 't-order' },
  ]);
});

test('только целое слово: часть другого слова не находится, у английского только окончания числа', () => {
  expect(found('Подзаявка и подтикет')).toEqual([]);
  expect(found('Your requester is here', 'en')).toEqual([]);
  expect(found('Two requests', 'en')).toEqual([{ found: 'requests', replacement: null, termId: 't-order' }]);
  expect(found('Send the request', 'en')).toEqual([{ found: 'request', replacement: 'order', termId: 't-order' }]);
});

test('допустимый вариант не находится, хотя содержит запрещённый', () => {
  expect(found('Это заявка на доработку, а это заявка')).toEqual([{ found: 'заявка', replacement: 'заказ', termId: 't-order' }]);
  expect(matchGlossary('Это заявка на доработку', 'ru', TERMS)).toEqual([]);
});

test('термин в адресе внутри текста не находится', () => {
  expect(found('Смотрите https://help.smartup.uz/zayavka и www.example.com/заявка', 'ru')).toEqual([]);
  expect(found('Manba: https://smartup.uz/zayavka/list', 'uz')).toEqual([]);
  expect(found('Pochta zayavka@smartup.uz va zayavka.smartup.uz', 'uz')).toEqual([]);
});

test("узбекский апостроф: o' и oʻ, g' и gʻ считаются одной буквой", () => {
  expect(found("Yangi so'rovnoma yarating", 'uz')).toEqual([{ found: "so'rovnoma", replacement: "so'rov", termId: 't-request' }]);
  expect(found('Yangi soʻrovnoma yarating', 'uz')).toEqual([{ found: 'soʻrovnoma', replacement: "so'rov", termId: 't-request' }]);
  expect(found('Yangi so‘rovnoma yarating', 'uz')).toEqual([{ found: 'so‘rovnoma', replacement: "so'rov", termId: 't-request' }]);
  // Узбекские окончания прибавляются к слову целиком: форма с окончанием находится без замены.
  const hits = matchGlossary('Zayavka va tiketlar', 'uz', TERMS);
  expect(hits.map((hit) => [hit.found, hit.replacement])).toEqual([
    ['Zayavka', 'Buyurtma'],
    ['tiketlar', null],
  ]);
});

test('язык без вариантов и пустой глоссарий ничего не находят', () => {
  expect(matchGlossary('заявка', 'ru', [])).toEqual([]);
  expect(matchGlossary('заявка', 'en', TERMS)).toEqual([]);
  // Термина на языке нет: вариант находится, замены нет.
  const noTarget = term('t-x', { ru: 'заказ' }, { uz: ['zayavka'] });
  expect(matchGlossary('zayavka', 'uz', [noTarget])).toEqual([{ start: 0, end: 7, termId: 't-x', found: 'zayavka', replacement: null }]);
});

test('более точный термин сильнее короткого: вариант одного термина внутри термина другого не находится', () => {
  const cashier = term('t-cashier', { ru: 'кассирша' }, {});
  const short = term('t-short', { ru: 'продавец' }, { ru: ['кассир'] });
  expect(matchGlossary('Позовите кассиршу', 'ru', [short, cashier])).toEqual([]);
  expect(matchGlossary('Позовите кассира', 'ru', [short, cashier]).map((hit) => hit.found)).toEqual(['кассира']);
});

const p = (id: string, ...content: object[]) => ({ type: 'paragraph', attrs: { id }, content });
const t = (text: string, marks?: object[]) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const link = (href: string) => [{ type: 'link', attrs: { href } }];
const doc = (...blocks: object[]) => ({ version: 1, blocks }) as unknown as SolutionDoc;

test('в документе: текст ссылки ищется, адрес ссылки, отметка code и блок кода нет', () => {
  const value = doc(
    p('p000000001', t('Нажмите '), t('заявка', link('https://help.smartup.uz/zayavka')), t(' и затем '), t('заявка', [{ type: 'code' }])),
    { type: 'codeBlock', attrs: { id: 'c000000001' }, content: [{ type: 'text', text: 'select * from заявка' }] },
    { type: 'step', attrs: { id: 's000000001' }, content: [p('s000000001p', t('Сохраните заявку'))] },
  );
  const hits = glossaryInDoc(value, 'ru', TERMS);
  expect(hits.map((hit) => ({ blockId: hit.blockId, found: hit.found, replacement: hit.replacement }))).toEqual([
    { blockId: 'p000000001', found: 'заявка', replacement: 'заказ' },
    { blockId: 's000000001p', found: 'заявку', replacement: null },
  ]);
  // Границы считаются по тексту блока: текстовые узлы подряд.
  expect(hits[0]).toMatchObject({ start: 8, end: 14 });
});

test('в документе: заголовок, ячейка таблицы, подпись изображения, название видео и заголовок сворачиваемого блока', () => {
  const value = doc(
    { type: 'heading', attrs: { id: 'h000000001', level: 2 }, content: [t('Заявка')] },
    {
      type: 'table',
      attrs: { id: 'tb00000001' },
      content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [p('tc00000001', t('тикет'))] }] }],
    },
    { type: 'image', attrs: { id: 'im00000001', fileId: '0190f0f0-0000-7000-8000-000000000001', alt: 'заявка на снимке', caption: 'Окно заявка' } },
    { type: 'video', attrs: { id: 'vd00000001', provider: 'youtube', videoId: 'abcdefghijk', title: 'Как создать заявка' } },
    { type: 'details', attrs: { id: 'dt00000001' }, content: [{ type: 'detailsSummary', content: [{ type: 'text', text: 'Если заявка не видна' }] }, p('dt00000001p', t('Текст'))] },
  );
  expect(glossaryInDoc(value, 'ru', TERMS).map((hit) => [hit.blockId, hit.found])).toEqual([
    ['h000000001', 'Заявка'],
    ['tc00000001', 'тикет'],
    // Описание для незрячих (alt) не ищется: это не текст статьи.
    ['im00000001', 'заявка'],
    ['vd00000001', 'заявка'],
    ['dt00000001', 'заявка'],
  ]);
});

test('в документе: термин на стыке текста и кода не находится, перевод строки граница', () => {
  const value = doc(p('p000000001', t('заяв'), t('ка', [{ type: 'code' }])), p('p000000002', t('новая'), { type: 'hardBreak' }, t('заявка')));
  const hits = glossaryInDoc(value, 'ru', TERMS);
  expect(hits.map((hit) => [hit.blockId, hit.start, hit.end])).toEqual([['p000000002', 6, 12]]);
});

/** Лучшее время из нескольких прогонов: машина под нагрузкой, а предел про сложность, а не про одну паузу. */
function bestMs(fn: () => void, runs = 5): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < runs; i += 1) {
    const at = performance.now();
    fn();
    best = Math.min(best, performance.now() - at);
  }
  return best;
}

test('B-M8: слово из 10 000 знаков без пробелов (как адрес почты без опоры) обрабатывается быстро', () => {
  const text = `${'a'.repeat(10_000)} заявка`;
  expect(matchGlossary(text, 'ru', TERMS)).toHaveLength(1);
  expect(bestMs(() => matchGlossary(text, 'ru', TERMS))).toBeLessThan(20);
});

test('U-I3: 300 терминов и документ из 200 блоков проходятся целиком быстрее 200 мс', () => {
  const words = ['склад', 'остаток', 'документ', 'проводка', 'накладная', 'клиент', 'заказ', 'отчёт', 'период', 'касса'];
  const many: GlossaryTerm[] = Array.from({ length: 300 }, (_, i) =>
    term(`t-${i}`, { ru: `термин${i}` }, { ru: [`вариант${i}`, `запрет${i} слово`] }, { ru: [`допустимо${i}`] }),
  );
  const text = Array.from({ length: 40 }, (_, i) => words[i % words.length]).join(' ').slice(0, 300);
  const doc = { version: 1, blocks: Array.from({ length: 200 }, (_, i) => ({ type: 'paragraph', attrs: { id: `perf${String(i).padStart(6, '0')}` }, content: [{ type: 'text', text: `${text} вариант${i}` }] })) } as unknown as SolutionDoc;
  expect(glossaryInDoc(doc, 'ru', many)).toHaveLength(200);
  expect(bestMs(() => glossaryInDoc(doc, 'ru', many), 3)).toBeLessThan(200);
});

test('U-M2: пункт готовности ищет без подписей и названий видео (их редактор не подсвечивает), проверка качества с ними', () => {
  const doc = { version: 1, blocks: [{ type: 'image', attrs: { id: 'imag000001', fileId: '0190f000-0000-7000-8000-000000000001', alt: null, caption: 'Окно заявка' } }] } as unknown as SolutionDoc;
  expect(glossaryInDoc(doc, 'ru', TERMS)).toHaveLength(1);
  expect(glossaryInDoc(doc, 'ru', TERMS, { media: false })).toEqual([]);
});
