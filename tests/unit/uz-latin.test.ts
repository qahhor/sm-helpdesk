import { expect, test } from 'vitest';
import { toLegacyUzLatin, toReformUzLatin, uzLatinPatternSource } from '@/lib/uz-latin';

// Две записи узбекской латиницы (решение владельца от 08.12.2026): новая (õ, ğ, ş, ç) и действующая (o', g', sh, ch).

test.each([
  ['õçirib qõyiş', "o'chirib qo'yish"],
  ['ğoya', "g'oya"],
  ['Õzbekiston', "O'zbekiston"],
  ['Ğalla', "G'alla"],
  ['Şahar', 'Shahar'],
  ['ŞAHAR', 'SHAHAR'],
  ['JŞŞIR', 'JSHSHIR'],
  ['Çiqiş', 'Chiqish'],
  ['ÇIQIŞ', 'CHIQISH'],
  ['Ş', 'Sh'],
  ['ŏzbek ōzbek ḡoya', "o'zbek o'zbek g'oya"],
  ["ma'lumot", "ma'lumot"],
  // Буква и знак над ней отдельными знаками.
  ['õçiriş ğoya', "o'chirish g'oya"],
  // ș с запятой снизу печатают вместо ş.
  ['ișlamayapti', 'ishlamayapti'],
  ['Привет, hello', 'Привет, hello'],
])('в действующую запись: %s', (reform, legacy) => {
  expect(toLegacyUzLatin(reform)).toBe(legacy);
  expect(toLegacyUzLatin(legacy)).toBe(legacy);
});

test.each([
  ["o'chirib qo'yish", 'õçirib qõyiş'],
  ['oʻchirib qoʻyish', 'õçirib qõyiş'],
  ['o‘chirib qo’yish', 'õçirib qõyiş'],
  ['oʼchirib qo`yish qo´yish', 'õçirib qõyiş qõyiş'],
  ["g'oya", 'ğoya'],
  ["O'zbekiston G'alla", 'Õzbekiston Ğalla'],
  ['Shahar SHAHAR shahar', 'Şahar ŞAHAR şahar'],
  ['Chiqish CHIQISH', 'Çiqiş ÇIQIŞ'],
  ['JSHSHIR', 'JŞŞIR'],
  ["ma'lumot e'lon a'zo ta'minot", "ma'lumot e'lon a'zo ta'minot"],
  ['ma’lumot eʼlon aʻzo', "ma'lumot e'lon a'zo"],
  ["tog' bog'", 'toğ boğ'],
  ["qo'ng'iroq", 'qõnğiroq'],
  // s'h это две буквы, а не ş.
  ["Is'hoq", "Is'hoq"],
])('в новую запись: %s', (legacy, reform) => {
  expect(toReformUzLatin(legacy)).toBe(reform);
  expect(toReformUzLatin(reform)).toBe(reform);
});

test('туда и обратно: новая запись возвращается к себе', () => {
  for (const reform of ['õçirib qõyiş', 'Şahar ŞAHAR', 'JŞŞIR', "Õzbekiston ma'lumot", 'Ğoya ğoya Ç ç Ş', 'Mijoz çatda yozdi: iş bõlmadi'])
    expect(toReformUzLatin(toLegacyUzLatin(reform))).toBe(reform);
});

test('выражение поиска находит обе записи с любым апострофом и регистром', () => {
  const re = new RegExp(`^${uzLatinPatternSource("o'chirish g'oya")}$`, 'iu');
  for (const text of ["o'chirish g'oya", 'oʻchirish gʻoya', 'õçiriş ğoya', 'ÕÇIRIŞ ĞOYA', "O‘chirish G’oya"]) expect(re.test(text)).toBe(true);
  expect(re.test('ochirish goya')).toBe(false);
  expect(new RegExp(`^${uzLatinPatternSource('Şõrtan (a+b)')}$`, 'iu').test("Sho'rtan (a+b)")).toBe(true);
});
