import { expect, test } from 'vitest';
import { foldText } from '@/modules/hdc/search/fold';

// Свёртка написаний вместо soundex (план W6, решение 8): кириллица русского и узбекского в латиницу по одной схеме,
// апострофы узбекской латиницы убраны, похожие по звучанию буквы сведены.

test('узбекский: кириллица и латиница с апострофами сворачиваются в одно', () => {
  expect(foldText("to'lov o'tmayapti")).toBe('tolov otmayapti');
  expect(foldText('тўлов ўтмаяпти')).toBe('tolov otmayapti');
  expect(foldText('toʻlov oʻtmayapti')).toBe('tolov otmayapti');
  expect(foldText('to‘lov o‘tmayapti')).toBe('tolov otmayapti');
  expect(foldText('tolov otmayapti')).toBe('tolov otmayapti');
  expect(foldText("g'alla")).toBe(foldText('ғалла'));
});

test('x, h и kh дают h; q даёт k', () => {
  expect(foldText('xisobot')).toBe(foldText('hisobot'));
  expect(foldText('ҳисобот')).toBe('hisobot');
  expect(foldText('хисобот')).toBe('hisobot');
  expect(foldText('khisobot')).toBe('hisobot');
  expect(foldText('karz')).toBe(foldText('qarz'));
  expect(foldText('қарз')).toBe('karz');
});

test('русский латиницей находит русский кириллицей', () => {
  expect(foldText('накладная')).toBe(foldText('nakladnaya'));
  expect(foldText('Накладные')).toBe('nakladnie');
  expect(foldText('цена')).toBe(foldText('tsena'));
  expect(foldText('цена')).toBe('sena');
  expect(foldText('объём')).toBe('obem');
  expect(foldText('этаж')).toBe('etaj');
  expect(foldText('etazh')).toBe('etaj');
  expect(foldText('сыр')).toBe('sir');
});

test('двойные буквы в одну, регистр, знаки препинания и цифры', () => {
  expect(foldText('Касса')).toBe('kasa');
  expect(foldText('ОШИБКА 5.12, SUP-1042!')).toBe('oshibka 5 12 sup 1042');
  expect(foldText('  много   пробелов ')).toBe('mnogo probelov');
  expect(foldText('')).toBe('');
});

test('узбекские ё и начальное е кириллицы совпадают с yo и ye латиницы (план IMP1, решение 2)', () => {
  expect(foldText('ёрдам')).toBe(foldText('yordam'));
  expect(foldText('ёрдам')).toBe(foldText('Yordam'));
  expect(foldText('етказиб бериш')).toBe(foldText('yetkazib berish'));
  expect(foldText('Етказиб')).toBe(foldText('yetkazib'));
  expect(foldText('йўқ')).toBe(foldText("yo'q"));
  expect(foldText('йўқ')).toBe(foldText('yõq'));
  expect(foldText('объект')).toBe(foldText("ob'yekt"));
  // Русские ё и е по-прежнему одно.
  expect(foldText('объём')).toBe(foldText('объем'));
  expect(foldText('ёлка')).toBe(foldText('елка'));
});

test('повторная свёртка ничего не меняет', () => {
  for (const sample of ['yordam', 'ёрдам', 'yyoo', 'yye', 'yeye', "ob'yekt", "to'lov o'tmayapti", 'тўлов', 'xisobot', 'kkh', 'tss', 'zzh', 'щука', 'ЁЖ', 'Ц', 'ʻ', 'xxhq', 'накладная', 'kh h x', 'ttss'])
    expect(foldText(foldText(sample)), sample).toBe(foldText(sample));
});
