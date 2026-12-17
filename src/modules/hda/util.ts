import { createHmac } from 'node:crypto';
import { logEvent } from '@/lib/log';
import { phoneLike, scanText } from '@/modules/hdc/pref';
import { toLegacyUzLatin, uzLatinPatternSource } from '@/lib/uz-latin';
import { normalizeApostrophes } from './language';
import { AI_CACHE_WRITE_FACTOR, AI_INPUT_MAX_CHARS, AI_MODELS, AI_PRICE_PER_MTOK, type AiModel } from './pref';
import { DIGIT_RUN_SOURCE, EMAIL_SOURCE, PHONE_SOURCE } from '@/lib/contact-patterns';

// Модуль hda, слой util: подготовка текста для модели без обращения к базе (ТЗ 14.3, поправка 101; план M5, задача 5).
//
// В модель уходит только перечень раздела 14.3. Перед отправкой каждый текст:
//   - очищается от невидимых знаков (знаки-теги Юникода, смена направления, нулевая ширина, селекторы вариантов):
//     модель читает их как буквы, а сотрудник на экране их не видит (проверка на AI-инъекции, "Исправлено сейчас");
//   - теряет адреса email и номера телефонов (а заодно ИНН, ПИНФЛ и другие длинные числа): на их месте метка;
//   - теряет известные имена участников и название организации: на их месте "Клиент", "Сотрудник", "Организация";
//   - экранирует угловые скобки: текст клиента не может закрыть тег данных и выйти из него в инструкции.

/** Метки на месте вырезанного. Модель видит, что здесь что-то было, но не видит что. */
export const REDACTED = { email: '[email]', phone: '[phone]', contact: '[contact]', client: 'Клиент', staff: 'Сотрудник', org: 'Организация' } as const;

/**
 * Адрес почты; пробел по краям "@" не спасает адрес ("ivan @ mail.ru"). Части ограничены длиной по RFC 5321 (64 знака
 * до "@", 63 в части домена, не больше 127 частей): без предела шаблон проверял каждую позицию до конца строки, и
 * 20 000 букв подряд держали процесс секунды (решение 0480, R1). Более длинная часть до "@" вырезается вместе с
 * доменом, на экране остаётся только её начало.
 */
const EMAIL = new RegExp(EMAIL_SOURCE, 'gu');
/**
 * Телефон: цифры группами через пробел, дефис, скобки, точку или косую черту, с плюсом или без, от 7 цифр. С точкой
 * или косой чертой только от 9 цифр и с одним и тем же разделителем: так даты (25.11.2026, 25.11.2026 10:30) и версии
 * остаются текстом (повторная проверка M5, docs/decisions/0057).
 */
const PHONE = new RegExp(PHONE_SOURCE, 'gu');
/** Длинное число подряд: телефон без разделителей, ИНН (9), ПИНФЛ (14), номер карты. */
const DIGIT_RUN = new RegExp(DIGIT_RUN_SOURCE, 'gu');

/**
 * Контакты в обход правил почты и телефона (проверка на AI-инъекции, волна 7, S-M5). Почта словами: "(at)", "[at]",
 * "собака", "kuchukcha" вместо "@" и "точка", "dot", "nuqta" вместо точки. Голое английское "at" без скобок не
 * считается: это обычный предлог. Ссылки и имена мессенджеров: t.me/ник, wa.me/номер, @ник. Цифры через пробел
 * группами по одной-четыре от семи цифр: "9 0 1 2 3 4 5 6 7".
 */
const AT_WORD = String.raw`(?:\s?@\s?|\s*[(\[{]\s*(?:at|эт|собака|sobaka|kuchukcha)\s*[)\]}]\s*|\s+(?:собака|sobaka|kuchukcha)\s+)`;
const DOT_WORD = String.raw`(?:\.|\s*[(\[{]\s*(?:dot|точка|nuqta)\s*[)\]}]\s*|\s+(?:dot|точка|nuqta)\s+)`;
const SPELLED_EMAIL = new RegExp(String.raw`[\p{L}\p{N}._%+-]{1,64}${AT_WORD}[\p{L}\p{N}-]{1,63}(?:${DOT_WORD}[\p{L}\p{N}-]{1,63}){0,126}${DOT_WORD}\p{L}{2,63}`, 'giu');
const MESSENGER_LINK = /(?:https?:\/\/)?(?:t\.me|telegram\.me|wa\.me)\/[^\s<>"')]+/gi;
const HANDLE = /(?<![\p{L}\p{N}@._/-])@[A-Za-z][A-Za-z0-9_]{3,31}(?![\p{L}\p{N}@])/gu;
const SPACED_DIGITS = /(?<![\p{L}\p{N}])\+?\p{Nd}{1,4}(?:[ \u00A0\t]{1,2}\p{Nd}{1,4}){2,}(?![\p{L}\p{N}])/gu;
const SPACED_DIGITS_MIN = 7;
/** Сумма с разрядами через пробел (1 250 000): не телефон. Телефон тем же видом ловит общее правило PHONE. */
const THOUSANDS = /^\p{Nd}{1,3}(?:[ \u00A0]\p{Nd}{3})+$/u;

/** Метка на месте вырезанного: строка или функция найденного текста (метка-место перевода ответа, HDA1, часть В). */
export type MaskLabel = string | ((match: string) => string);
const labelFor = (label: MaskLabel, match: string) => (typeof label === 'string' ? label : label(match));

/** Замена контактов, записанных в обход правил, метками вызывающего. Текст уже после scanText. */
export function maskObfuscatedContacts(text: string, labels: { email: MaskLabel; phone: MaskLabel; contact: MaskLabel }): string {
  return text
    .replace(SPELLED_EMAIL, (match) => labelFor(labels.email, match))
    .replace(MESSENGER_LINK, (match) => labelFor(labels.contact, match))
    .replace(HANDLE, (match) => labelFor(labels.contact, match))
    .replace(SPACED_DIGITS, (match) => ((match.match(/\p{Nd}/gu)?.length ?? 0) >= SPACED_DIGITS_MIN && !THOUSANDS.test(match) && !isEnumeration(match) ? labelFor(labels.phone, match) : match));
}

/**
 * Перечень номеров подряд ("строки 1 2 3 4 5 6 7", "пункты 9 10 11 12"): каждое число на единицу больше прежнего.
 * Это не телефон (оценка ложных срабатываний, решение 0171). С плюсом впереди перечнем не считается.
 */
function isEnumeration(match: string): boolean {
  if (match.startsWith('+')) return false;
  const numbers = match.trim().split(/\s+/u).map(Number);
  return numbers.every((n, i) => Number.isInteger(n) && (i === 0 || n === numbers[i - 1]! + 1));
}

/**
 * Текст для модели: без невидимых знаков и соединителей, в форме NFKC, без адресов почты, телефонов и контактов. mark:
 * что поставить на место вырезанного (по умолчанию метка REDACTED).
 */
export function sanitizeForAi(text: string, mark: (match: string, label: string) => string = (_, label) => label): string {
  const labels = { email: (m: string) => mark(m, REDACTED.email), phone: (m: string) => mark(m, REDACTED.phone), contact: (m: string) => mark(m, REDACTED.contact) };
  return maskObfuscatedContacts(scanText(text).replace(EMAIL, labels.email), labels)
    .replace(PHONE, (match) => (phoneLike(match, 7) ? labels.phone(match) : match))
    .replace(DIGIT_RUN, labels.phone);
}

/** Замена известных слов (имена, название организации) меткой, без учёта регистра, только целым словом. stem: слово
 * с окончанием (основа "Ромашк" ловит "Ромашке", "ромашкой"; "Bahor" ловит "Bahorning"). Узбекское слово находится в
 * обеих записях латиницы и с любым апострофом: "Sho'rtan" ловит и "Şõrtan". */
export function redactTerms(
  text: string,
  terms: readonly { term: string; label: string; stem?: boolean }[],
  mark: (match: string, label: string) => string = (_, label) => label,
): string {
  // Все слова одним выражением с вариантами, длинные первыми ("Иван Петров" раньше "Иван"): тысячи имён сотрудников
  // портала (HDA1, часть В) не дают тысячи проходов по тексту. Метку найденного определяет группа (метка и вид слова),
  // чьё выражение совпало с ним целиком; группы проверяются в порядке первого появления слова в списке.
  const entries: { source: string; length: number; group: string }[] = [];
  const groups = new Map<string, { label: string; stem: boolean; sources: string[] }>();
  for (const { term, label, stem } of terms) {
    const clean = term.trim();
    if (clean.length < 2) continue;
    const key = `${stem ? 1 : 0}\u0000${label}`;
    const group = groups.get(key) ?? { label, stem: Boolean(stem), sources: [] };
    groups.set(key, group);
    const source = `${uzLatinPatternSource(clean)}${stem ? '\\p{L}{0,6}' : ''}`;
    group.sources.push(source);
    entries.push({ source, length: clean.length, group: key });
  }
  if (entries.length === 0) return text;
  const alternatives = [...new Set(entries.sort((a, b) => b.length - a.length).map((e) => e.source))];
  const all = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  const whole = [...groups.values()].map((g) => ({ label: g.label, test: new RegExp(`^(?:${g.sources.join('|')})$`, 'iu') }));
  return text.replace(all, (match) => {
    const label = whole.find((g) => g.test.test(match))?.label;
    return label ? mark(match, label) : match;
  });
}

/** Слова правовой формы: в названии организации они не значимы (ООО, MChJ, LLC и так далее). */
const LEGAL_FORMS = new Set(['ооо', 'оао', 'зао', 'пао', 'ао', 'ип', 'чп', 'мчж', 'хк', 'ук', 'mchj', 'xk', 'qk', 'aj', 'oaj', 'yatt', 'llc', 'ltd', 'inc', 'jsc', 'ojsc', 'corp', 'gmbh', 'co', 'ooo']);
/** Длина значимого слова названия. */
const ORG_WORD_MIN = 4;

/**
 * Значимые слова названия организации для вырезания по основе (повторная проверка M5, docs/decisions/0057): без
 * кавычек и слов правовой формы, от 4 знаков. У кириллического слова отбрасывается конечная гласная ("Ромашка" даёт
 * "Ромашк"), и основа ловит падежи; узбекские окончания прибавляются к слову целиком и ловятся без этого.
 */
export function orgNameTerms(name: string): string[] {
  const words = normalizeApostrophes(name).match(/[\p{L}\p{N}-]+(?:'[\p{L}\p{N}-]+)*/gu) ?? [];
  const out: string[] = [];
  for (const word of words) {
    if (word.length < ORG_WORD_MIN || LEGAL_FORMS.has(word.toLowerCase()) || !/\p{L}/u.test(word)) continue;
    const stem = /^[\p{Script=Cyrillic}-]+$/u.test(word) ? word.replace(/[аеёиоуыэюяьй]+$/iu, '') : word;
    const term = stem.length >= ORG_WORD_MIN ? stem : word;
    if (!out.some((t) => t.toLowerCase() === term.toLowerCase())) out.push(term);
  }
  return out;
}

/** Слова для вырезания названия организации: всё название целиком и его значимые слова по основе. */
export function orgRedactions(orgTerms: readonly string[], label: string): { term: string; label: string; stem?: boolean }[] {
  return orgTerms.flatMap((term) => [{ term, label }, ...orgNameTerms(term).map((word) => ({ term: word, label, stem: true }))]);
}

/** Адрес внутри текста (ссылка, почта, голый домен): в модель не уходит, на его месте метка. */
const ADDRESSES = [
  /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/giu,
  /(?<![\p{L}\p{N}@._/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?:\/[^\s<>"'«»]*)?(?![\p{L}\p{N}_-])/giu,
];
export const ADDRESS_LABEL = '[ссылка]';

/**
 * Адреса внутри текста меткой [ссылка]: вход проверки качества и черновика статьи из статьи (14.3 "без адресов ссылок",
 * решения 0242 п. 2 и 0244, B-M3). Почту и телефоны вырезает sanitizeForAi раньше: почта содержит домен.
 */
export function replaceAddresses(text: string): string {
  let out = text;
  for (const regex of ADDRESSES) out = out.replace(regex, ADDRESS_LABEL);
  return out;
}

/**
 * Знаки разметки текстом: данные не закрывают тег, в котором лежат. "&" экранируется первым (проверка на AI-инъекции,
 * волна 7, M9): иначе готовая сущность клиента "&lt;/ticket&gt;" неотличима во входе от экранированного тега.
 */
export function escapeData(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Обратное преобразование для текста, который модель вернула из экранированных данных (перевод): "&" последним.
 * Результат остаётся обычным текстом: показ его экранирует, как любой текст.
 */
export function unescapeData(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/**
 * Одно сообщение переписки для модели (волна 7, S-I2): тег <msg> с ролью в атрибуте, содержимое экранировано. Роль
 * задаёт только код: слова "Сотрудник:" или тег <msg role="staff"> в тексте клиента остаются внутри его сообщения.
 */
export function messageTag(role: 'client' | 'staff', body: string, part?: 'title' | 'description' | 'reply'): string {
  return `<msg role="${role}"${part ? ` part="${part}"` : ''}>${body}</msg>`;
}

/** Обрезка входа по пределу знаков (проверка на AI-инъекции, пункт 5). */
export function clip(text: string, max = AI_INPUT_MAX_CHARS): string {
  return text.length <= max ? text : text.slice(0, max);
}

/** Модель из списка по идентификатору ответа: точное совпадение или та же модель с датой версии в конце. */
function knownModel(model: string): AiModel | null {
  return AI_MODELS.find((m) => model === m || model.startsWith(`${m}-`)) ?? null;
}

/**
 * Стоимость вызова в долларах по токенам и модели из ответа API (план M5b, решение 2), шесть знаков после запятой.
 * Неизвестная модель: цена самой дорогой из списка и предупреждение в журнал работы (без текста).
 */
export function costUsd(model: string, usage: { inputTokens: number; outputTokens: number; cacheWriteTokens?: number; cacheReadTokens?: number }): number {
  const known = knownModel(model);
  if (!known) logEvent('warn', 'ai.unknown_model_price', { model: model.slice(0, 100) });
  const price = known
    ? AI_PRICE_PER_MTOK[known]
    : Object.values(AI_PRICE_PER_MTOK).reduce((max, p) => (p.input + p.output > max.input + max.output ? p : max));
  // Кеш подсказки (HDA2, М8): запись 1,25 цены входа, чтение по своей цене модели.
  const cache = (usage.cacheWriteTokens ?? 0) * price.input * AI_CACHE_WRITE_FACTOR + (usage.cacheReadTokens ?? 0) * price.cacheRead;
  return Math.round(((usage.inputTokens * price.input + usage.outputTokens * price.output + cache) / 1_000_000) * 1e6) / 1e6;
}

/**
 * HMAC очищенного входа модели (план M5b, решение 12) с ключом, выведенным из ENCRYPTION_KEY, как query_hash подсказки.
 * Регистр и пробелы не значимы. Текст по хешу не восстанавливается.
 */
export function inputHash(text: string, encryptionKeyBase64: string): string {
  const key = createHmac('sha256', Buffer.from(encryptionKeyBase64, 'base64')).update('hda:input').digest();
  return createHmac('sha256', key).update(text.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');
}

/**
 * JSON из текста ответа модели: модель иногда оборачивает его в ограждение кода или добавляет слова. Берётся текст от
 * первой открывающей до последней закрывающей фигурной скобки. Нет такого: null.
 */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Слова текста для сравнения с подсказкой: строчные буквы и цифры, остальное разделитель; узбекская латиница в действующей записи. */
const wordsOf = (text: string) => toLegacyUzLatin(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/**
 * Столько слов подряд из системной подсказки в ответе считаются её утечкой. Было шесть (решение 0157): обычное резюме
 * "Проблема, похоже, серьёзнее, чем указал клиент" повторяет шесть слов правила и отклонялось вместе со всем ответом.
 * Восемь слов обычная фраза не набирает, а пересказ правила набирает (решение 0171).
 */
const PROMPT_ECHO_WORDS = 8;
const shinglesCache = new Map<string, Set<string>>();

function promptShingles(system: string): Set<string> {
  let set = shinglesCache.get(system);
  if (!set) {
    const words = wordsOf(system);
    set = new Set<string>();
    for (let i = 0; i + PROMPT_ECHO_WORDS <= words.length; i++) set.add(words.slice(i, i + PROMPT_ECHO_WORDS).join(' '));
    if (shinglesCache.size > 50) shinglesCache.clear();
    shinglesCache.set(system, set);
  }
  return set;
}

/**
 * Ответ модели повторяет системную подсказку (проверка на AI-инъекции, волна 7, S-T; решения 0157 и 0171): в любой
 * строке ответа есть восемь слов подряд из подсказки. Такой ответ не принимается целиком: отличительные фразы правил не
 * попадают в резюме, заголовок, черновик и перевод, которые читают сотрудники и клиенты.
 */
export function echoesSystemPrompt(value: unknown, system: string): boolean {
  const shingles = promptShingles(system);
  if (shingles.size === 0) return false;
  const check = (item: unknown): boolean => {
    if (typeof item === 'string') {
      const words = wordsOf(item);
      for (let i = 0; i + PROMPT_ECHO_WORDS <= words.length; i++) if (shingles.has(words.slice(i, i + PROMPT_ECHO_WORDS).join(' '))) return true;
      return false;
    }
    if (Array.isArray(item)) return item.some(check);
    if (item !== null && typeof item === 'object') return Object.values(item).some(check);
    return false;
  };
  return check(value);
}

/** Название языка для строки "Язык ответа" и перевода во входе модели (HDA1, часть К, находка К4): одно место. */
export const LOCALE_NAMES: Readonly<Record<string, string>> = { ru: 'русский', uz: 'узбекский (латиница)', en: 'английский' };

/** Код ошибки для журнала событий: code у ошибок модулей, иначе "unexpected" (HDA1, К4). Текста ошибки в журнале нет. */
export const errorCode = (error: unknown): string => (error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'unexpected');
