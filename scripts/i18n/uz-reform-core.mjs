// Перевод узбекских текстов в новую запись латиницы (õ, ğ, ş, ç; решение владельца от 08.12.2026). Само преобразование
// букв живёт в src/lib/uz-latin.ts, здесь то, что его окружает: строка интерфейса с разметкой ICU и тегами, документ
// Markdown, английские слова и адреса, которые не переводятся. Чистые функции без файлов: их берут скрипт
// scripts/i18n/uz-reform.mjs, проверка pnpm check и тесты.
import { toLegacyUzLatin, toReformUzLatin, UZ_APOSTROPHE_CHARS } from '../../src/lib/uz-latin.mjs';

const APOSTROPHES = UZ_APOSTROPHE_CHARS;
const isApostrophe = (/** @type {string} */ ch) => ch !== '' && APOSTROPHES.includes(ch);

/** Слово "chat" узбекский язык заимствовал: оно переводится, даже если стоит в английской строке. */
const BORROWED = new Set(['chat']);

/**
 * Узбекские окончания после английского названия: множественное число, принадлежность и падеж в любом сочетании
 * ("Chromeda", "Excel'dagi", "Telegram'ga"). В действующей записи.
 */
const AFFIXES = (() => {
  const out = new Set();
  for (const plural of ['', 'lar'])
    for (const possessive of ['', 'i', 'si', 'im', 'ing', 'imiz', 'ingiz'])
      for (const end of ['', 'ni', 'ning', 'ga', 'ka', 'qa', 'da', 'dan', 'dagi', 'gacha', 'dek', 'day', 'mi', 'chi', 'ku'])
        if (plural + possessive + end !== '') out.add(plural + possessive + end);
  for (const extra of ['li', 'siz', 'lik', 'chi', 'cha']) out.add(extra);
  return out;
})();
const isAffix = (/** @type {string} */ text) => AFFIXES.has(toLegacyUzLatin(text).toLowerCase().replace(new RegExp(`[${APOSTROPHES}]`, 'g'), "'"));

/** Английское слово, после которого узбекское окончание пишется слитно, не короче этого ("Chromeda"). */
const JOINED_MIN = 4;
/** Английское слово на o или g перед апострофом защищается без проверки регистра, если оно не короче этого. */
const APOSTROPHE_BASE_MIN = 3;

/**
 * Английские слова, которые не переводятся.
 * @typedef {{ lower: Set<string>; exact: Set<string> }} EnglishWords
 */

/**
 * @param {Iterable<string>} texts
 * @returns {EnglishWords}
 */
export function englishWords(texts) {
  const lower = new Set();
  const exact = new Set();
  for (const text of texts)
    for (const word of text.match(/\p{L}[\p{L}\p{N}]*/gu) ?? []) {
      exact.add(word);
      lower.add(word.toLowerCase());
    }
  return { lower, exact };
}

/** @type {EnglishWords} */
const NO_ENGLISH = { lower: new Set(), exact: new Set() };

/** Куски, которые не переводятся: код в обратных кавычках, адреса, почта, упоминания, имена файлов и пути, команды бота. */
const PROTECTED = new RegExp(
  [
    '`[^`\\n]+`',
    '\\b[hH][tT][tT][pP][sS]?:\\/\\/[^\\s<>"«»]+',
    '\\b[wW]{3}\\.[^\\s<>"«»]+',
    '[\\p{L}\\p{N}._%+-]+@[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)+',
    '(?<![\\p{L}\\p{N}_])@[\\p{L}\\p{N}_]+',
    // Домен или имя файла с необязательным путём: example.uz/path, messages/uz.json, report.xlsx. Слово с апострофом
    // после точки это не домен ("vaqt.so'rov"), сокращение с заглавной в конце тоже ("F.I.Sh."): последняя часть домена
    // и расширение файла пишутся строчными.
    `(?<![\\p{L}\\p{N}@._/-])(?:[\\p{L}\\p{N}_-]+\\/)*(?:[a-zA-Z0-9_](?:[a-zA-Z0-9_-]*[a-zA-Z0-9_])?\\.)+[a-z][a-z0-9]{1,62}(?![\\p{L}\\p{N}_-]|[${APOSTROPHES}]\\p{L})(?:\\/[^\\s<>"«»]*)?`,
    // Команда бота и путь от корня: /start, /help/a/12.
    '(?<![\\p{L}\\p{N}/:.<])\\/[a-z][a-z0-9_]*(?:\\/[a-z0-9_.-]+)*',
  ].join('|'),
  'gu',
);
/** Знаки конца предложения после адреса к адресу не относятся. */
const TRAILING = /[.,;:!?)\]]+$/u;

const WORD = new RegExp(`[\\p{L}\\p{N}_]+(?:[${APOSTROPHES}-][\\p{L}\\p{N}_]+)*[${APOSTROPHES}]?`, 'gu');
const SEGMENTS = new RegExp(`([${APOSTROPHES}-])`, 'u');

/**
 * Слово с дефисами и апострофами: части из английской строки остаются как есть, остальное переводится.
 * @param {string} token
 * @param {EnglishWords} english
 */
function convertToken(token, english) {
  const parts = token.split(SEGMENTS);
  let out = '';
  let plain = '';
  const flush = () => {
    out += toReformUzLatin(plain);
    plain = '';
  };
  for (let i = 0; i < parts.length; i += 2) {
    const segment = parts[i] ?? '';
    const separator = parts[i + 1] ?? '';
    const lower = segment.toLowerCase();
    let kept = english.lower.has(lower) && !BORROWED.has(lower);
    if (kept && isApostrophe(separator) && /[og]$/i.test(segment)) {
      // "to'lov" при английском "to" это узбекское слово, а "blog'da" и "Go'da" это название с окончанием: название
      // длиннее двух букв или записано, как в английской строке, с заглавной, и после апострофа стоит окончание.
      const rest = parts.slice(i + 2).join('');
      const named = segment.length >= APOSTROPHE_BASE_MIN || (english.exact.has(segment) && /\p{Lu}/u.test(segment));
      kept = named && (rest === '' || isAffix(rest));
    }
    if (kept) {
      flush();
      out += segment + (isApostrophe(separator) ? "'" : separator);
      continue;
    }
    // Английское название с окончанием слитно: "Chromeda", "WhatsAppdagi".
    let joined = 0;
    if (segment.length > JOINED_MIN && !english.lower.has(lower))
      for (let cut = segment.length - 1; cut >= JOINED_MIN; cut--) {
        const base = lower.slice(0, cut);
        if (english.lower.has(base) && !BORROWED.has(base) && isAffix(segment.slice(cut))) {
          joined = cut;
          break;
        }
      }
    if (joined > 0) {
      flush();
      out += segment.slice(0, joined);
      plain = segment.slice(joined) + separator;
      continue;
    }
    plain += segment + separator;
  }
  flush();
  return out;
}

/**
 * Обычный текст без разметки: адреса и код остаются, слова переводятся.
 * @param {string} text
 * @param {EnglishWords} english
 */
function convertText(text, english) {
  const words = (/** @type {string} */ chunk) => chunk.replace(WORD, (token) => convertToken(token, english));
  let out = '';
  let last = 0;
  for (const match of text.matchAll(PROTECTED)) {
    let kept = match[0];
    // Обратные кавычки закрыты, у остального знаки конца предложения к адресу не относятся.
    if (!kept.startsWith('`')) kept = kept.replace(TRAILING, '');
    out += words(text.slice(last, match.index)) + kept;
    last = match.index + kept.length;
  }
  return out + words(text.slice(last));
}

const TAG = /^<\/?[\p{L}\p{N}_-]+\s*\/?>/u;
const BRANCHING = new Set(['plural', 'select', 'selectordinal']);

/**
 * Строка ICU MessageFormat: текст (и текст веток plural и select) проходит через onText, имена переменных, заголовки
 * и ключи веток, теги остаются как есть. Разбор по скобкам.
 * @param {string} message
 * @param {(text: string) => string} onText
 */
export function mapIcuText(message, onText) {
  let i = 0;
  const n = message.length;

  /** Аргумент от "{" до парной "}". */
  const argument = () => {
    const start = i;
    i++;
    let commas = 0;
    let type = '';
    let head = i;
    // Имя и тип: до второй запятой или до конца аргумента.
    while (i < n && message[i] !== '}' && message[i] !== '{') {
      if (message[i] === ',') {
        commas++;
        if (commas === 1) head = i + 1;
        if (commas === 2) {
          type = message.slice(head, i).trim();
          i++;
          break;
        }
      }
      i++;
    }
    if (commas < 2 || !BRANCHING.has(type)) {
      // Простая подстановка или формат числа и даты: как есть до парной скобки.
      let depth = 1;
      while (i < n && depth > 0) {
        if (message[i] === '{') depth++;
        else if (message[i] === '}') depth--;
        i++;
      }
      return message.slice(start, i);
    }
    let out = message.slice(start, i);
    while (i < n) {
      const ch = message[i];
      if (ch === '}') {
        i++;
        return `${out}}`;
      }
      if (ch === '{') {
        i++;
        out += `{${body()}`;
        if (message[i] === '}') {
          out += '}';
          i++;
        }
        continue;
      }
      // Ключ ветки, offset:1 и пробелы между ветками.
      out += ch;
      i++;
    }
    return out;
  };

  /** Текст сообщения или ветки до "}" своего уровня. */
  const body = () => {
    let out = '';
    let text = '';
    while (i < n) {
      const ch = message[i];
      if (ch === '}') break;
      if (ch === '{') {
        out += onText(text);
        text = '';
        out += argument();
        continue;
      }
      if (ch === '<') {
        const tag = TAG.exec(message.slice(i, i + 80));
        if (tag) {
          out += onText(text) + tag[0];
          text = '';
          i += tag[0].length;
          continue;
        }
      }
      text += ch;
      i++;
    }
    return out + onText(text);
  };

  let out = '';
  while (i < n) {
    out += body();
    // Закрывающая скобка без пары: обычный знак.
    if (i < n) out += message[i++];
  }
  return out;
}

/**
 * Узбекская строка интерфейса в новой записи. en: английская строка того же ключа, её слова не переводятся.
 * @param {string} uz
 * @param {string} [en]
 */
export function toReformMessage(uz, en = '') {
  /** @type {string[]} */
  const texts = [];
  mapIcuText(en, (text) => (texts.push(text.replace(PROTECTED, ' ')), text));
  const english = en === '' ? NO_ENGLISH : englishWords(texts);
  return mapIcuText(uz, (text) => convertText(text, english));
}

/**
 * Обычный узбекский текст (ячейка глоссария) в новой записи: без ICU, с защитой адресов и английских слов.
 * @param {string} uz
 * @param {EnglishWords} [english]
 */
export function toReformPlain(uz, english = NO_ENGLISH) {
  return convertText(uz, english);
}

const FENCE = /^\s*(```|~~~)/;
/** Адрес ссылки Markdown, тег HTML и комментарий: не текст. */
const MARKDOWN_SKIP = /\]\([^)\s]*\)|<!--[\s\S]*?-->|<\/?[a-z][^<>]*>/giu;

/**
 * Документ Markdown в новой записи. Не трогает блоки кода, код в обратных кавычках, адреса ссылок, теги, имена файлов
 * и слова из english (слова английской версии документа и названия продуктов).
 * @param {string} markdown
 * @param {EnglishWords} [english]
 */
export function toReformMarkdown(markdown, english = NO_ENGLISH) {
  let fenced = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (FENCE.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      let out = '';
      let last = 0;
      for (const match of line.matchAll(MARKDOWN_SKIP)) {
        out += convertText(line.slice(last, match.index), english) + match[0];
        last = match.index + match[0].length;
      }
      return out + convertText(line.slice(last), english);
    })
    .join('\n');
}

/**
 * Ячейки строки CSV как они записаны, вместе с кавычками. Перевод строки внутри ячейки не поддерживается (в
 * glossary.csv его нет).
 * @param {string} line
 * @returns {string[]}
 */
export function splitCsvLine(line) {
  /** @type {string[]} */
  const cells = [];
  let cell = '';
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) {
      cells.push(cell);
      cell = '';
    } else cell += ch;
  }
  cells.push(cell);
  return cells;
}

const isQuoted = (/** @type {string} */ raw) => raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"');
const csvValue = (/** @type {string} */ raw) => (isQuoted(raw) ? raw.slice(1, -1).replaceAll('""', '"') : raw);
const csvCell = (/** @type {string} */ value, /** @type {boolean} */ quoted) => (quoted || /[",]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/**
 * Столбец uz таблицы глоссария в новой записи; английские слова берутся из столбца en той же строки. Остальные ячейки
 * остаются побайтно прежними.
 * @param {string} csv
 */
export function toReformGlossaryCsv(csv) {
  const lines = csv.split('\n');
  const header = splitCsvLine((lines[0] ?? '').replace(/\r$/, '')).map(csvValue);
  const uzAt = header.indexOf('uz');
  const enAt = header.indexOf('en');
  if (uzAt < 0) return csv;
  return lines
    .map((raw, index) => {
      const eol = raw.endsWith('\r') ? '\r' : '';
      const line = eol ? raw.slice(0, -1) : raw;
      if (index === 0 || line === '') return raw;
      const cells = splitCsvLine(line);
      const rawCell = cells[uzAt] ?? '';
      const before = csvValue(rawCell);
      const after = toReformPlain(before, englishWords([csvValue(cells[enAt] ?? '')]));
      if (after === before) return raw;
      cells[uzAt] = csvCell(after, isQuoted(rawCell));
      return cells.join(',') + eol;
    })
    .join('\n');
}

/**
 * Плоский список строк файла сообщений: ключи через точку. Своя функция, а не flatten из scripts/checks/messages.mjs:
 * скрипт перевода работает без установленных зависимостей, а тот файл тянет разбор ICU.
 * @param {unknown} tree
 * @param {string} [prefix]
 * @param {Map<string, string>} [out]
 * @returns {Map<string, string>}
 */
export function flattenMessages(tree, prefix = '', out = new Map()) {
  if (tree !== null && typeof tree === 'object')
    for (const [key, value] of Object.entries(tree)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (value !== null && typeof value === 'object') flattenMessages(value, path, out);
      else out.set(path, String(value));
    }
  return out;
}

/**
 * Ключи, значения которых изменились бы при переводе в новую запись.
 * @param {Map<string, string>} uz плоский список строк узбекского
 * @param {Map<string, string>} en плоский список строк английского
 * @returns {string[]}
 */
export function notReformed(uz, en) {
  /** @type {string[]} */
  const keys = [];
  for (const [key, value] of uz) if (toReformMessage(value, en.get(key) ?? '') !== value) keys.push(key);
  return keys;
}
