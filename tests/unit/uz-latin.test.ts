import { expect, test } from 'vitest';
import { hasUzCyrillic, toLegacyUzLatin, toReformUzLatin, uzCyrillicToLatin, uzLatinPatternSource } from '@/lib/uz-latin';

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

// Узбекская кириллица в действующую латиницу (план IMP1, решение 1): клиенты ещё пишут кириллицей, справка в латинице.
test.each([
  ['ёрдам', 'yordam'],
  ['Ёрдам беринг', 'Yordam bering'],
  ['етказиб бериш', 'yetkazib berish'],
  ['Етказиб', 'Yetkazib'],
  ['мен', 'men'],
  ['оила', 'oila'],
  // е после гласной и после ъ: ye.
  ['соат иеро', 'soat iyero'],
  ['объект', "ob'yekt"],
  ['юк', 'yuk'],
  ['Яна', 'Yana'],
  ['цех', 'tsex'],
  ['маълумот', "ma'lumot"],
  ['ўчириш', "o'chirish"],
  ['Ўзбекистон', "O'zbekiston"],
  ['ғалла', "g'alla"],
  ['қарз', 'qarz'],
  ['ҳисобот', 'hisobot'],
  ['хато', 'xato'],
  ['шаҳар', 'shahar'],
  ['Шаҳар', 'Shahar'],
  ['ШАҲАР', 'SHAHAR'],
  ['ЧИҚИШ', 'CHIQISH'],
  ['чиқиш', 'chiqish'],
  ['мебель', 'mebel'],
  ['Тўлов ўтмаяпти, 5 марта!', "To'lov o'tmayapti, 5 marta!"],
  ['Hello, мир', 'Hello, mir'],
])('кириллица в действующую запись: %s', (cyrillic, legacy) => {
  expect(uzCyrillicToLatin(cyrillic)).toBe(legacy);
  // Латиницу функция не трогает.
  expect(uzCyrillicToLatin(legacy)).toBe(legacy);
});

test('кириллица в новую запись через действующую', () => {
  expect(toReformUzLatin(uzCyrillicToLatin('Ҳисоботни ўчириш'))).toBe('Hisobotni õçiriş');
  expect(toReformUzLatin(uzCyrillicToLatin('ёрдам беринг'))).toBe('yordam bering');
});

test('признак узбекской кириллицы: буквы ў, қ, ғ, ҳ', () => {
  for (const text of ['тўлов', 'ҚАРЗ', 'ғалла', 'ҳисобот', 'Ўзбекистон']) expect(hasUzCyrillic(text), text).toBe(true);
  for (const text of ['отчёт не открывается', 'hisobot', 'õçiriş', '']) expect(hasUzCyrillic(text), text).toBe(false);
});
