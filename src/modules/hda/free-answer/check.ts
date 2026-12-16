import type { Locale } from '@/i18n/locales';
import { findInText, isAllowedDomain } from '@/modules/hdk/api/text-checks';
import { normalizeApostrophes, detectLanguage } from '../language';
import { echoesSystemPrompt, maskObfuscatedContacts } from '../util';
import { EMAIL_STRICT_SOURCE } from '@/lib/contact-patterns';

// Модуль hda: проверка свободного ответа помощника перед показом клиенту (решение 0450, FR-AI-03 в новой редакции;
// план HG1, шаг HG1-2). Чистые функции без базы и без модели.
//
// Модель пишет ответ своими словами только по найденным источникам и ставит в каждом абзаце ссылку вида [1]. Код
// принимает ответ, только если в нём нет ничего, чего нет в процитированных источниках:
//   - у каждого абзаца есть ссылка, и каждая ссылка ведёт на найденный источник;
//   - числа, фрагменты в кавычках (названия экранов и кнопок) и код есть в процитированных источниках или в обращении;
//   - адреса только из процитированных источников и с разрешённых доменов портала;
//   - нет почты, телефонов, длинных чисел, адресов прописью, ников и мессенджеров, которых нет в источниках;
//   - нет внутренних имён и серверов (проверка FR-SOL-04);
//   - нет обещаний сроков, компенсаций и изменений в продукте и слов "точно", "гарантированно" на языках портала;
//   - нет восьми слов подряд из системной подсказки;
//   - язык ответа равен языку обращения, длина не больше FREE_ANSWER_MAX_CHARS, без HTML и картинок.
// Любое нарушение: ответ не показывается, клиент получает ответ решением (FR-AI-03, вид 1) или передачу.

export const FREE_ANSWER_MAX_CHARS = 1200;

export const FREE_SOURCE_KINDS = ['solution', 'article', 'problem', 'announcement', 'action'] as const;
export type FreeSourceKind = (typeof FREE_SOURCE_KINDS)[number];

/** Источник ответа: то, что модель получила в теге sources под номером ref. text: весь текст, который видит клиент. */
export type FreeSource = { ref: number; kind: FreeSourceKind; id: string; title: string; text: string; links: readonly string[] };

export type FreeAnswerInput = {
  text: string;
  sources: readonly FreeSource[];
  /** Очищенный текст обращения, который получила модель: числа и названия из него в ответе разрешены. */
  ticketText: string;
  locale: Locale;
  system: string;
  allowedDomains: readonly string[];
};

export const FREE_ANSWER_ISSUES = ['empty', 'length', 'markup', 'uncited_paragraph', 'unknown_source', 'number', 'quote', 'code', 'link', 'contact', 'internal', 'promise', 'prompt_echo', 'language'] as const;
export type FreeAnswerIssueKind = (typeof FREE_ANSWER_ISSUES)[number];
export type FreeAnswerIssue = { kind: FreeAnswerIssueKind; sample: string };
export type FreeAnswerCheck = { issues: FreeAnswerIssue[]; cited: number[] };

const CITATION = /\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g;
const LIST_MARKER = /^[ \t]*(?:\d{1,2}[.)]|[-*•])[ \t]+/gm;
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"'«»()]+/gi;
// Части адресов ограничены длиной (решение 0480, R1): без предела длинный текст разбирался за квадратичное время.
const EMAIL_IN_TEXT = new RegExp(EMAIL_STRICT_SOURCE, 'gu');
const DOMAIN_IN_TEXT = /(?<![\p{L}\p{N}@._/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?![\p{L}\p{N}_-])/giu;
const NUMBER = /\d{1,3}(?:[   ,.]\d{3})+(?!\d)|\d+/g;
const QUOTED = /«([^«»]+)»|"([^"]+)"|“([^“”]+)”|„([^„“”]+)[“”]/g;
const CODE = /```([\s\S]*?)```|`([^`\n]+)`/g;
const HTML_TAG = /<\/?[a-z][^>]*>/i;
const IMAGE = /!\[[^\]]*\]\(/;
const TRAILING = /[.,;:!?)\]]+$/;
/** Адрес словами: "узел точка com", "uzel nuqta uz" (как в сверке перевода текста клиента, решение 0150). */
const SPELLED_ADDRESS = /[\p{L}\p{N}_-]{2,63}[\s([{]{1,8}(?:точка|тчк|dot|nuqta)[\s)\]}]{1,8}(?:com|net|org|ru|uz|io|info|biz|xyz|kz|su|рф|ком|ру|уз|орг)(?![\p{L}\p{N}])/giu;
const MESSENGER = /(?<![\p{L}\p{N}])(?:telegram\p{L}*|телеграм\p{L}*|whatsapp\p{L}*|ватсап\p{L}*|viber\p{L}*|вайбер\p{L}*|signal|сигнал)(?![\p{L}\p{N}])/giu;

/**
 * Обещания и слова уверенности (FR-AI-11, правила голоса 8.13). Проверяются на всех языках портала сразу: ответ на
 * русском с английским обещанием тоже не проходит. prefix: начало слова в любой форме; whole: слово целиком; text:
 * сочетание слов.
 */
const PROMISES: readonly { mode: 'prefix' | 'whole' | 'text'; word: string }[] = [
  ...['гарантир', 'компенсац', 'исправим', 'исправят', 'обещ', 'возмест', 'кафолат', 'kafolat', 'kompensatsiya', "va'da", 'tuzatamiz', 'tuzatiladi', 'guarantee', 'compensat', 'refund', 'promis'].map((word) => ({ mode: 'prefix' as const, word })),
  ...['точно', 'наверняка', 'definitely', 'certainly'].map((word) => ({ mode: 'whole' as const, word })),
  ...['в следующей версии', 'в следующем релизе', 'в ближайшем обновлении', 'keyingi versiyada', 'keyingi yangilanishda', 'will be fixed', 'will fix', 'next release', 'next version', 'next update'].map((word) => ({ mode: 'text' as const, word })),
];
const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PROMISE_PATTERN = new RegExp(
  PROMISES.map(({ mode, word }) => `(?<![\\p{L}\\p{N}])${escape(word)}${mode === 'prefix' ? '' : '(?![\\p{L}\\p{N}])'}`).join('|'),
  'iu',
);

/** Номера процитированных источников по порядку возрастания, без повторов. */
export function parseCitations(text: string): number[] {
  const refs = new Set<number>();
  for (const match of text.matchAll(CITATION)) for (const part of match[1]!.split(',')) refs.add(Number(part.trim()));
  return [...refs].sort((a, b) => a - b);
}

const norm = (text: string) => normalizeApostrophes(text.normalize('NFKC').toLowerCase()).replace(/[«»“”„"]/g, '').replace(/\s+/g, ' ').trim();
const numbersOf = (text: string) => (text.replace(URL_IN_TEXT, ' ').match(NUMBER) ?? []).map((n) => n.replace(/\D/g, ''));
const urlsOf = (text: string) => [...text.matchAll(URL_IN_TEXT)].map((match) => match[0].replace(TRAILING, ''));
const hostOf = (address: string) => {
  try {
    return new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`).hostname;
  } catch {
    return '';
  }
};

/** Проверка свободного ответа. Пустой список нарушений: ответ можно показывать клиенту. */
export function checkFreeAnswer(input: FreeAnswerInput): FreeAnswerCheck {
  const issues = new Map<FreeAnswerIssueKind, string>();
  const add = (kind: FreeAnswerIssueKind, sample: string) => {
    if (!issues.has(kind)) issues.set(kind, sample.slice(0, 80));
  };
  const text = input.text.replace(/\r\n?/g, '\n').trim();
  const known = new Map(input.sources.map((source) => [source.ref, source]));
  const cited = parseCitations(text);
  const result = () => ({ issues: FREE_ANSWER_ISSUES.filter((kind) => issues.has(kind)).map((kind) => ({ kind, sample: issues.get(kind)! })), cited: cited.filter((ref) => known.has(ref)) });

  if (text === '') {
    add('empty', '');
    return result();
  }
  if (text.length > FREE_ANSWER_MAX_CHARS) add('length', String(text.length));
  if (HTML_TAG.test(text)) add('markup', text.match(HTML_TAG)![0]);
  if (IMAGE.test(text)) add('markup', '![');

  // 1. Ссылки на источники: в каждом абзаце, и только на найденные.
  for (const paragraph of text.split(/\n[ \t]*\n/)) {
    if (paragraph.trim() !== '' && parseCitations(paragraph).length === 0) add('uncited_paragraph', paragraph.trim());
  }
  for (const ref of cited) if (!known.has(ref)) add('unknown_source', `[${ref}]`);

  const citedSources = cited.flatMap((ref) => (known.has(ref) ? [known.get(ref)!] : []));
  const sourceText = citedSources.map((source) => `${source.title}\n${source.text}`).join('\n');
  const allowedText = `${sourceText}\n${input.ticketText}`;
  const allowedNorm = norm(allowedText);
  const body = text.replace(CITATION, ' ');

  // 2. Числа: номера шагов списка не считаются.
  const allowedNumbers = new Set(numbersOf(allowedText));
  for (const number of numbersOf(body.replace(LIST_MARKER, ''))) if (!allowedNumbers.has(number)) add('number', number);

  // 3. Фрагменты в кавычках и код: дословно (без учёта регистра и вида кавычек) из источников или обращения.
  for (const match of body.matchAll(QUOTED)) {
    const inner = norm(match[1] ?? match[2] ?? match[3] ?? match[4] ?? '');
    if (inner !== '' && !allowedNorm.includes(inner)) add('quote', match[0]);
  }
  for (const match of body.matchAll(CODE)) {
    const inner = norm(match[1] ?? match[2] ?? '');
    if (inner !== '' && !allowedNorm.includes(inner)) add('code', match[0]);
  }

  // 4. Адреса: из процитированных источников и с разрешённых доменов. Почта в ответе всегда контакт.
  const sourceLinks = new Set([...citedSources.flatMap((source) => source.links), ...urlsOf(sourceText)].map((link) => link.replace(TRAILING, '').toLowerCase()));
  for (const url of urlsOf(body)) {
    if (!sourceLinks.has(url.toLowerCase()) || !isAllowedDomain(hostOf(url), input.allowedDomains)) add('link', url);
  }
  const withoutUrls = body.replace(URL_IN_TEXT, ' ');
  for (const match of withoutUrls.matchAll(EMAIL_IN_TEXT)) add('contact', match[0]);
  const sourceNorm = norm(sourceText);
  for (const match of withoutUrls.replace(EMAIL_IN_TEXT, ' ').matchAll(DOMAIN_IN_TEXT)) {
    const domain = match[0].toLowerCase();
    if (!sourceNorm.includes(domain) || !isAllowedDomain(domain, input.allowedDomains)) add('link', domain);
  }

  // 5. Контакты и внутренние имена (FR-SOL-04), которых нет в источниках.
  for (const hit of findInText(withoutUrls)) {
    if (sourceNorm.includes(norm(hit.text))) continue;
    add(hit.kind === 'server' || hit.kind === 'internal' ? 'internal' : 'contact', hit.text);
  }
  const masked = maskObfuscatedContacts(withoutUrls, { email: '\u0000', phone: '\u0000', contact: '\u0000' });
  if (masked !== withoutUrls) add('contact', withoutUrls.slice(masked.indexOf('\u0000'), masked.indexOf('\u0000') + 40));
  for (const match of withoutUrls.matchAll(SPELLED_ADDRESS)) add('contact', match[0]);
  for (const match of withoutUrls.matchAll(MESSENGER)) if (!sourceNorm.includes(norm(match[0]))) add('contact', match[0]);

  // 6. Обещания, эхо подсказки, язык.
  const promise = normalizeApostrophes(body).match(PROMISE_PATTERN);
  if (promise) add('promise', promise[0]);
  if (echoesSystemPrompt(body, input.system)) add('prompt_echo', '');
  const language = detectLanguage(body.replace(URL_IN_TEXT, ' ').replace(QUOTED, ' '), input.locale);
  if (language !== input.locale) add('language', language ?? 'unknown');

  return result();
}
