// Узбекская латиница в двух записях (решение владельца от 08.12.2026): портал пишет в алфавите проекта реформы
// (õ, ğ, ş, ç), а люди ещё долго печатают в действующей записи (o', g', sh, ch). Внутри портала всё, что сравнивает,
// ищет или распознаёт узбекский текст, работает в действующей записи: вход приводится функцией toLegacyUzLatin.
// Тексты интерфейса и документы переводятся в новую запись функцией toReformUzLatin.
//
// Чистый модуль без зависимостей на обычном JavaScript с типами в JSDoc: его берут и src (через uz-latin.ts), и
// scripts (Node читает файл .mjs напрямую). Логика одна на весь репозиторий.

/** Все виды апострофа, которыми пишут o' и g' и знак tutuq belgisi. */
export const UZ_APOSTROPHE_CHARS = "'‘ʻ’ʼ`´";

const UPPER = /\p{Lu}/u;
const LOWER = /\p{Ll}/u;

/** Буква и знак над ней отдельными знаками (форма NFD): õ как o и тильда, ğ как g и бреве, ş и ç с седилью. */
const DECOMPOSED = /[oO][\u0303\u0304\u0306]|[gG][\u0304\u0306]|[sScC]\u0327/g;
/** @type {Readonly<Record<string, string>>} */
const REFORM_APOSTROPHE = {
  õ: "o'", ŏ: "o'", ō: "o'", Õ: "O'", Ŏ: "O'", Ō: "O'", ğ: "g'", ḡ: "g'", Ğ: "G'", Ḡ: "G'",
};
/** ș с запятой снизу (румынская раскладка) печатают вместо ş. */
/** @type {Readonly<Record<string, string>>} */
const REFORM_DIGRAPH = { ş: 'sh', ș: 'sh', ç: 'ch', Ş: 'SH', Ș: 'SH', Ç: 'CH' };

/**
 * Новая запись в действующую: õ в o', ğ в g', ş в sh, ç в ch. Заглавная Ş даёт Sh перед строчной буквой и SH внутри
 * слова из заглавных ("Şahar" это "Shahar", "JŞŞIR" это "JSHSHIR"). Текст в действующей записи не меняется.
 * @param {string} text
 * @returns {string}
 */
export function toLegacyUzLatin(text) {
  return text
    .replace(DECOMPOSED, (pair) => pair.normalize('NFC'))
    .replace(/[õŏōÕŎŌğḡĞḠ]/g, (ch) => REFORM_APOSTROPHE[ch] ?? ch)
    .replace(/[şșçŞȘÇ]/g, (ch, /** @type {number} */ at, /** @type {string} */ all) => {
      const pair = REFORM_DIGRAPH[ch] ?? ch;
      if (LOWER.test(ch)) return pair;
      const next = all.charAt(at + 1);
      const prev = all.charAt(at - 1);
      if (LOWER.test(next)) return pair.charAt(0) + pair.charAt(1).toLowerCase();
      return UPPER.test(next) || UPPER.test(prev) ? pair : pair.charAt(0) + pair.charAt(1).toLowerCase();
    });
}

const OG_APOSTROPHE = new RegExp(`([oOgG])[${UZ_APOSTROPHE_CHARS}]`, 'g');
const TUTUQ = new RegExp(`(?<=\\p{L})[${UZ_APOSTROPHE_CHARS}](?=\\p{L})`, 'gu');
/** @type {Readonly<Record<string, string>>} */
const TO_REFORM = { o: 'õ', O: 'Õ', g: 'ğ', G: 'Ğ' };

/**
 * Обычный узбекский текст в новую запись: o и g с апострофом любого вида в õ и ğ, sh в ş, ch в ç (Sh и SH в Ş).
 * Апостроф между другими буквами (tutuq belgisi: ma'lumot, e'lon) становится прямым. Английские слова, адреса и
 * разметку функция не различает: для строк интерфейса и документов есть toReformMessage и toReformMarkdown
 * (scripts/i18n/uz-reform-core.mjs).
 * @param {string} text
 * @returns {string}
 */
export function toReformUzLatin(text) {
  return text
    .replace(OG_APOSTROPHE, (_, /** @type {string} */ letter) => TO_REFORM[letter] ?? letter)
    .replace(/[sS][hH]/g, (pair) => (pair.charAt(0) === 's' ? 'ş' : 'Ş'))
    .replace(/[cC][hH]/g, (pair) => (pair.charAt(0) === 'c' ? 'ç' : 'Ç'))
    .replace(TUTUQ, "'");
}

const APOSTROPHE_CLASS = `[${UZ_APOSTROPHE_CHARS}]`;
const escapeRegExp = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Исходник регулярного выражения, которое находит слово или фразу в обеих записях и с любым апострофом: "o'chirish"
 * находит и "oʻchirish", и "õçiriş". Для поиска с флагами i и u там, где нужны места в исходном тексте (подсветка
 * глоссария, вырезание имён): привести сам текст нельзя, у записей разная длина.
 * @param {string} literal
 * @returns {string}
 */
export function uzLatinPatternSource(literal) {
  const legacy = toLegacyUzLatin(literal);
  let out = '';
  for (let i = 0; i < legacy.length; i++) {
    const ch = legacy.charAt(i);
    const next = legacy.charAt(i + 1);
    const lower = ch.toLowerCase();
    if ((lower === 'o' || lower === 'g') && next !== '' && UZ_APOSTROPHE_CHARS.includes(next)) {
      out += `(?:${ch}${APOSTROPHE_CLASS}|${lower === 'o' ? '[õŏō]' : '[ğḡ]'})`;
      i++;
    } else if ((lower === 's' || lower === 'c') && next.toLowerCase() === 'h') {
      out += `(?:${ch}${next}|${lower === 's' ? '[şș]' : 'ç'})`;
      i++;
    } else if (UZ_APOSTROPHE_CHARS.includes(ch)) out += APOSTROPHE_CLASS;
    else out += escapeRegExp(ch);
  }
  return out;
}

/** Буквы, которые есть только в узбекской кириллице: по ним текст узнаётся как узбекский, а не русский. */
export const UZ_CYRILLIC_LETTERS = /[ўқғҳЎҚҒҲ]/u;

/**
 * В тексте есть узбекская кириллица (ў, қ, ғ, ҳ). Русский текст и текст без этих букв признака не дают.
 * @param {string} text
 * @returns {boolean}
 */
export function hasUzCyrillic(text) {
  return UZ_CYRILLIC_LETTERS.test(text);
}

/** Строчные буквы кириллицы и их запись в действующей латинице; е отдельно (зависит от места в слове). */
/** @type {Readonly<Record<string, string>>} */
const CYRILLIC_LATIN = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n',
  о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: "'", ы: 'i',
  ь: '', э: 'e', ю: 'yu', я: 'ya', ў: "o'", қ: 'q', ғ: "g'", ҳ: 'h',
};
/** Гласные и знаки, после которых е читается как ye (ўер, оила, объект). */
const YE_AFTER = /[аеёиоуўэюяъьАЕЁИОУЎЭЮЯЪЬ]/u;
const LETTER = /\p{L}/u;
const CYRILLIC_CHAR = /[а-яёўқғҳА-ЯЁЎҚҒҲ]/gu;

/**
 * Узбекская кириллица в действующую латиницу (план IMP1, решение 1): ў в o', ғ в g', қ в q, ҳ в h, х в x, ш в sh,
 * ч в ch, ё в yo, ю в yu, я в ya, ц в ts, ъ в апостроф, ь опускается; е в начале слова и после гласной даёт ye, иначе e.
 * Заглавная буква из двух латинских даёт "Sh" перед строчной и "SH" внутри слова из заглавных. Латиница и прочие знаки
 * не меняются. Русские слова функция не отличает: зовут её там, где текст узбекский (признак hasUzCyrillic или язык
 * документа).
 * @param {string} text
 * @returns {string}
 */
export function uzCyrillicToLatin(text) {
  return text.replace(CYRILLIC_CHAR, (ch, /** @type {number} */ at, /** @type {string} */ all) => {
    const lower = ch.toLowerCase();
    const prev = all.charAt(at - 1);
    const latin = lower === 'е' ? (prev === '' || !LETTER.test(prev) || YE_AFTER.test(prev) ? 'ye' : 'e') : (CYRILLIC_LATIN[lower] ?? ch);
    if (ch === lower || latin === '') return latin;
    if (latin.length === 1 || latin.charAt(1) === "'") return latin.charAt(0).toUpperCase() + latin.slice(1);
    const next = all.charAt(at + 1);
    const allCaps = UPPER.test(next) || (!LOWER.test(next) && UPPER.test(prev));
    return allCaps ? latin.toUpperCase() : latin.charAt(0).toUpperCase() + latin.slice(1);
  });
}
