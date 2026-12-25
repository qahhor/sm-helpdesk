// Проверки файлов сообщений messages/<язык>.json:
// - полнота: в каждом языке те же ключи, что в русском (FR-I18N-04);
// - ICU: строка разбирается, подстановки те же, что в русском; аргументов {x, date} и {x, time} нет: дата приходит
//   в сообщение готовой строкой помощника src/i18n/format.ts (решение 0194);
// - слова: правила голоса и словаря (ТЗ, раздел 8.13), см. docs/decisions/0005-message-namespaces.md. Узбекские правила
//   записаны в действующей записи латиницы (o', g', sh, ch): строка перед сравнением приводится к ней, и правило
//   ловит нарушение в новой записи (õ, ğ, ş, ç);
// - запись: узбекские строки записаны в новой записи латиницы (решение владельца от 08.12.2026).
import { parse, TYPE } from '@formatjs/icu-messageformat-parser';
import { toLegacyUzLatin, UZ_APOSTROPHE_CHARS } from '../../src/lib/uz-latin.mjs';
import { notReformed } from '../i18n/uz-reform-core.mjs';

const REFERENCE = 'ru';

/** @typedef {{ locale: string; key: string; problem: string }} Problem */
/** @typedef {{ [key: string]: string | Tree }} Tree */

/**
 * Плоский список: ключи через точку.
 * @param {Tree} tree
 * @param {string} [prefix]
 * @returns {Map<string, string>}
 */
export function flatten(tree, prefix = '') {
  /** @type {Map<string, string>} */
  const flat = new Map();
  for (const [key, value] of Object.entries(tree ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object') for (const [k, v] of flatten(value, path)) flat.set(k, v);
    else flat.set(path, String(value));
  }
  return flat;
}

/**
 * @param {Record<string, Tree>} sources сообщения по языкам
 * @returns {Problem[]}
 */
export function checkCompleteness(sources) {
  /** @type {Problem[]} */
  const problems = [];
  const reference = flatten(sources[REFERENCE] ?? {});
  for (const [locale, tree] of Object.entries(sources)) {
    const flat = flatten(tree);
    for (const [key, value] of flat) if (value.trim() === '') problems.push({ locale, key, problem: 'empty' });
    if (locale === REFERENCE) continue;
    for (const key of reference.keys()) if (!flat.has(key)) problems.push({ locale, key, problem: 'missing' });
    for (const key of flat.keys()) if (!reference.has(key)) problems.push({ locale, key, problem: 'extra' });
  }
  return problems;
}

/**
 * Имена подстановок строки ICU. Бросает ошибку, если строка не разбирается.
 * @param {string} message
 * @returns {Set<string>}
 */
function icuArguments(message) {
  /** @type {Set<string>} */
  const names = new Set();
  const walk = (/** @type {import('@formatjs/icu-messageformat-parser').MessageFormatElement[]} */ elements) => {
    for (const element of elements) {
      if (element.type === TYPE.literal || element.type === TYPE.pound) continue;
      names.add(element.value);
      if (element.type === TYPE.plural || element.type === TYPE.select)
        for (const option of Object.values(element.options)) walk(option.value);
      if (element.type === TYPE.tag) walk(element.children);
    }
  };
  walk(parse(message));
  return names;
}

/**
 * Имена подстановок вида {x, date} и {x, time}: next-intl форматировал бы их сам, мимо помощника дат.
 * @param {string} message
 * @returns {string[]}
 */
function icuDateArguments(message) {
  /** @type {string[]} */
  const names = [];
  const walk = (/** @type {import('@formatjs/icu-messageformat-parser').MessageFormatElement[]} */ elements) => {
    for (const element of elements) {
      if (element.type === TYPE.date || element.type === TYPE.time) names.push(element.value);
      if (element.type === TYPE.plural || element.type === TYPE.select)
        for (const option of Object.values(element.options)) walk(option.value);
      if (element.type === TYPE.tag) walk(element.children);
    }
  };
  walk(parse(message));
  return names;
}

/**
 * @param {Record<string, Tree>} sources
 * @returns {Problem[]}
 */
export function checkIcu(sources) {
  /** @type {Problem[]} */
  const problems = [];
  /** @type {Map<string, Set<string>>} */
  const referenceArguments = new Map();
  const order = [REFERENCE, ...Object.keys(sources).filter((locale) => locale !== REFERENCE)];
  for (const locale of order) {
    for (const [key, value] of flatten(sources[locale] ?? {})) {
      let names;
      try {
        names = icuArguments(value);
      } catch {
        problems.push({ locale, key, problem: 'icu-syntax' });
        continue;
      }
      for (const name of icuDateArguments(value)) problems.push({ locale, key, problem: `icu-date:${name}` });
      if (locale === REFERENCE) referenceArguments.set(key, names);
      else {
        const expected = referenceArguments.get(key);
        if (!expected) continue;
        for (const name of expected)
          if (!names.has(name)) problems.push({ locale, key, problem: `missing-argument:${name}` });
        for (const name of names)
          if (!expected.has(name)) problems.push({ locale, key, problem: `extra-argument:${name}` });
      }
    }
  }
  return problems;
}

// Запрещённые слова. prefix: начало слова в любой форме ("тикет" ловит "тикетов").
// whole: только слово целиком ("точно" не ловит "точность").
/** @typedef {{ word: string; mode: 'prefix' | 'whole' | 'text' }} WordRule */
const prefix = (/** @type {string[]} */ ...words) => words.map((word) => /** @type {WordRule} */ ({ word, mode: 'prefix' }));
const whole = (/** @type {string[]} */ ...words) => words.map((word) => /** @type {WordRule} */ ({ word, mode: 'whole' }));

/** Для всех языков и пространств имён. */
const EVERYWHERE = [/** @type {WordRule} */ ({ word: 'Smartup ERP', mode: 'text' })];

/** По языкам, для всех пространств имён. */
/** @type {Record<string, WordRule[]>} */
const BY_LOCALE = {
  ru: [...prefix('тикет', 'заявк', 'кейс', 'инцидент', 'фич', 'гарантированн'), ...whole('FAQ', 'L1', 'L2', 'точно')],
  // "chop etish": публикация по-узбекски одним словом e'lon qilish (glossary.csv; проверка K1-K2, F18).
  uz: [...prefix('dala', 'дала', 'chop et')],
};

/** По языкам, только для текстов, которые читает клиент: интерфейс, вход, письма и бот (проверка main, Q14). */
/** @type {Record<string, WordRule[]>} */
const CLIENT_ONLY = {
  ru: [...whole('SLA'), ...prefix('эскалац', 'очеред')],
  en: [...whole('SLA'), ...prefix('ticket', 'escalat', 'queue')],
  uz: [...whole('SLA'), ...prefix('tiket', 'eskalatsiya')],
};
// Справку читают посетитель и клиент (вехи K3 и K4, задача 0): её пространства имён подчиняются тем же правилам слов.
// Сообщения бота в каналах связи (веха C0) тоже читает клиент.
const CLIENT_NAMESPACES = new Set(['common', 'client', 'auth', 'mail', 'bot', 'channels', 'kb', 'kbReader', 'kbFeedback', 'kbComments']);
/**
 * Экраны читателя справки: одно понятие одним словом (голос 8.13). Справка по-узбекски Yordam (glossary.csv; проход
 * исправлений K3 и K4, находка U-M9). В рабочем месте ma'lumotnoma значит справочник модулей и там допустимо.
 * @type {Record<string, WordRule[]>}
 */
const READER_ONLY = { uz: [...prefix("ma'lumotnoma")] };
const READER_NAMESPACES = new Set(['kb', 'kbReader', 'kbFeedback', 'kbComments']);

const LETTER = '[\\p{L}\\p{N}_]';
const escape = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ANY_APOSTROPHE = new RegExp(`[${UZ_APOSTROPHE_CHARS}]`, 'g');
/**
 * Текст, в котором ищутся слова правил: узбекский в действующей записи латиницы с прямым апострофом.
 * @param {string} locale
 * @param {string} text
 */
const forRules = (locale, text) => (locale === 'uz' ? toLegacyUzLatin(text).replace(ANY_APOSTROPHE, "'") : text);

/** @param {WordRule} rule */
function toRegExp(rule) {
  const word = escape(rule.word);
  if (rule.mode === 'text') return new RegExp(word, 'iu');
  const end = rule.mode === 'whole' ? `(?!${LETTER})` : '';
  return new RegExp(`(?<!${LETTER})${word}${end}`, 'iu');
}

/**
 * Запрещённые слова в произвольном тексте на языке locale (инструкции docs/guides, план подготовки M9, задача 7).
 * clientFacing: текст читает клиент, добавляются слова только для клиента. extra: свои правила проверки сверх общих.
 * @param {string} locale
 * @param {string} text
 * @param {boolean} clientFacing
 * @param {WordRule[]} [extra]
 * @returns {string[]} найденные слова правил
 */
export function forbiddenWordsIn(locale, text, clientFacing, extra = []) {
  const rules = [...EVERYWHERE, ...(BY_LOCALE[locale] ?? []), ...extra, ...(clientFacing ? (CLIENT_ONLY[locale] ?? []) : [])];
  const checked = forRules(locale, text);
  return rules.filter((rule) => toRegExp(rule).test(checked)).map((rule) => rule.word);
}

/** Правило слова начала: для проверок вне этого файла. */
export const prefixRule = prefix;

/** Имя правила в сообщении: слово "фич" показывается как запрещённое слово "фича". */
const DISPLAY = { фич: 'фича' };

/**
 * @param {Record<string, Tree>} sources
 * @returns {Problem[]}
 */
export function checkWords(sources) {
  /** @type {Problem[]} */
  const problems = [];
  for (const [locale, tree] of Object.entries(sources)) {
    for (const [key, value] of flatten(tree)) {
      const namespace = key.split('.')[0];
      const rules = [
        ...EVERYWHERE,
        ...(BY_LOCALE[locale] ?? []),
        ...(CLIENT_NAMESPACES.has(namespace) ? (CLIENT_ONLY[locale] ?? []) : []),
        ...(READER_NAMESPACES.has(namespace) ? (READER_ONLY[locale] ?? []) : []),
      ];
      const checked = forRules(locale, value);
      for (const rule of rules)
        if (toRegExp(rule).test(checked))
          problems.push({ locale, key, problem: `forbidden:${DISPLAY[rule.word] ?? rule.word}` });
      if (value.includes('\u2014')) problems.push({ locale, key, problem: 'forbidden:U+2014' });
      if (value.includes('\u2013')) problems.push({ locale, key, problem: 'forbidden:U+2013' });
    }
  }
  return problems;
}

/**
 * Термины, которые сверяются с русской строкой того же ключа (проверка K1-K2, F8). Пространство базы знаний по-узбекски
 * makon: maydon в интерфейсе значит "поле" ("Maydonlarni tekshiring"). Строка, где по-русски есть и поле, и
 * пространство, не проверяется.
 * @param {Record<string, Tree>} sources
 * @returns {Problem[]}
 */
export function checkTerms(sources) {
  /** @type {Problem[]} */
  const problems = [];
  const reference = flatten(sources[REFERENCE] ?? {});
  for (const [key, value] of flatten(sources.uz ?? {})) {
    const ru = (reference.get(key) ?? '').toLowerCase();
    if (!ru.includes('пространств') || /(?<![а-яё])пол[еяюйь]/u.test(ru)) continue;
    if (/maydon/iu.test(toLegacyUzLatin(value))) problems.push({ locale: 'uz', key, problem: 'term:maydon' });
  }
  return problems;
}

const BUTTON_KEY = /(^|\.)(submit|send|save|cancel|retry|button|[a-z]+Button|[a-z]+Action)$/;
const BUTTON_MAX_WORDS = 3;
/**
 * Подписи, которые называют предмет действия на странице с несколькими похожими кнопками: оставлены как есть до
 * отдельного пересмотра (решение 0319). Новые ключи сюда не добавляются без записи в решении.
 */
const BUTTON_EXCEPTIONS = new Set([
  'common.notifications.settings.ideas.save',
  'agent.settings.channels.whatsapp.billing.save',
  'agent.ideas.cycles.submit',
  'mail.holidaysReminder.button',
  'bot.notify.button',
  'channels.bot.group.connectButton',
  'widget.loader.button',
  'kbReader.export.sectionAction',
]);

/**
 * Экраны AI сотрудника (HDA2, Д8; решение 0568): кнопки не длиннее двух слов, как требует 8.13.
 */
export const AI_BUTTONS = {
  maxWords: 2,
  keys: /^agent\.(?:ticket\.(?:ai|chatSummary|freeAnswer|code)|aiReview|settings\.ai|codeKnowledge|candidates|digests)\./,
};

/**
 * Подпись кнопки: глагол, одно-два слова (UX-B-08, раздел 8.13; аудит удобства 06.12.2026, Х2; решение 0319). Ключ
 * кнопки узнаётся по имени, подстановка {name} считается одним словом, тексты ошибок (.errors.) не кнопки. options:
 * своё наибольшее число слов для ключей, подходящих под keys (AI_BUTTONS).
 * @param {Record<string, Tree>} sources
 * @param {{ maxWords?: number; keys?: RegExp }} [options]
 * @returns {Problem[]}
 */
export function checkButtons(sources, { maxWords = BUTTON_MAX_WORDS, keys } = {}) {
  /** @type {Problem[]} */
  const problems = [];
  for (const [locale, tree] of Object.entries(sources)) {
    for (const [key, value] of flatten(tree)) {
      if (!BUTTON_KEY.test(key) || key.includes('.errors.') || BUTTON_EXCEPTIONS.has(key) || (keys && !keys.test(key))) continue;
      const words = value.replace(/\{[^}]*\}/g, 'X').trim().split(/\s+/).length;
      if (words > maxWords) problems.push({ locale, key, problem: `button-words:${words}` });
    }
  }
  return problems;
}

/** Латинская буква вне узбекского алфавита проекта: a-z и õ, ğ, ş, ç. */
const FOREIGN_UZ_LETTER = /(?![A-Za-zõÕğĞşŞçÇ])\p{Script=Latin}/gu;

/**
 * Узбекские строки записаны в новой записи латиницы (õ, ğ, ş, ç): перевод строки в новую запись её не меняет. Так
 * строка новой вехи не вернёт o', g', sh и ch. Исправление: node scripts/i18n/uz-reform.mjs --write.
 * @param {Record<string, Tree>} sources
 * @returns {Problem[]}
 */
export function checkReform(sources) {
  const uz = flatten(sources.uz ?? {});
  const problems = notReformed(uz, flatten(sources.en ?? {})).map((key) => ({ locale: 'uz', key, problem: 'legacy-script: выполните node scripts/i18n/uz-reform.mjs --write' }));
  // Буквы чужих латинских алфавитов (ö вместо õ, ň вместо ng, турецкие İ и ı): перевод в новую запись их не меняет,
  // поэтому проверка выше их не видит. В узбекской строке допустимы только буквы a-z и õ, ğ, ş, ç (решение 0295).
  for (const [key, value] of uz) {
    const foreign = [...new Set(value.match(FOREIGN_UZ_LETTER) ?? [])];
    if (foreign.length > 0) problems.push({ locale: 'uz', key, problem: 'foreign-letter: ' + foreign.join(' ') });
  }
  return problems;
}
