import type { Locale } from '@/i18n/locales';
import type { SolutionDoc } from './doc-schema';

// Совпадение текста с глоссарием статей (веха K5, задача 0; KB-40, UX-W-15; решение 9 плана K5). Чистые функции без
// базы, общие для подсветки и замены в редакторе (поток Б), глоссария во входе перевода (поток А) и замечаний "термин"
// проверки качества (поток В).
//
// Правила решения 9:
// - ищутся запрещённые варианты языка текста; найденное место получает термин этого языка как замену;
// - целое слово без учёта регистра. Окончания: у кириллического слова основа без конечных гласных и до 6 букв после
//   неё (как orgNameTerms модуля hda); у латинского слова в узбекском тексте слово целиком и до 6 букв окончания
//   (узбекские окончания прибавляются к слову целиком); у остальных латинских слов только окончания числа (-s, -es,
//   's). Окончание есть у последнего слова варианта, слово короче 4 букв ищется только целиком;
// - узбекские апострофы (', ‘, ’, ʻ, ʼ, `) считаются одним знаком: o'zgartirish и oʻzgartirish одно слово;
// - замена одним нажатием только у точной формы варианта; у формы с окончанием replacement пустой (подсказка без
//   замены). Первая буква замены заглавная, если заглавная первая буква найденного;
// - адреса внутри текста (http, https, www, почта, домен) не ищутся. В документе не ищутся блок кода, текст с отметкой
//   code и адреса ссылок; текст ссылки ищется (замена сохраняет отметку ссылки, это дело редактора);
// - допустимый вариант и термин не находятся: из пересекающихся совпадений побеждает более длинное, затем более точное
//   (точная форма, затем более длинная основа), при равенстве допустимое. Так "заявка на доработку" (допустимый
//   вариант) закрывает запрещённое "заявка" внутри себя, а термин "кассирша" закрывает запрещённое "кассир" в
//   "кассиршу".

/** Термин глоссария (таблица hdk_glossary_terms потока Б): термин, допустимые и запрещённые варианты по языкам. */
export type GlossaryTerm = {
  termId: string;
  terms: Partial<Record<Locale, string>>;
  allowed: Partial<Record<Locale, string[]>>;
  forbidden: Partial<Record<Locale, string[]>>;
  note: string | null;
};

/**
 * Найденный запрещённый вариант: границы в тексте (индексы UTF-16, конец не входит), термин, найденный текст как в
 * тексте и замена (термин языка текста) или null у формы с окончанием и у термина без перевода на язык текста.
 */
export type GlossaryHit = { start: number; end: number; termId: string; found: string; replacement: string | null };

const APOSTROPHES = /['‘’ʻʼ`]/gu;
const APOSTROPHE_CLASS = "['\\u2018\\u2019\\u02BB\\u02BC`]";
/** Апострофы, которые не буквы по Unicode (ʻ и ʼ буквы сами): внутри слова они не граница. */
const NON_LETTER_APOSTROPHE = "['\\u2018\\u2019`]";
const BEFORE = `(?<![\\p{L}\\p{N}])(?<![\\p{L}\\p{N}]${NON_LETTER_APOSTROPHE})`;
const AFTER = `(?![\\p{L}\\p{N}])(?!${NON_LETTER_APOSTROPHE}[\\p{L}\\p{N}])`;
const CYRILLIC_WORD = /^[\p{Script=Cyrillic}-]+$/u;
const STEM_MIN = 4;
const ENDING_MAX = 6;

/** Адреса в тексте: как в сверке перевода (translation.ts), термины внутри них не ищутся. */
const ADDRESSES = [
  /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/giu,
  /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu,
  /(?<![\p{L}\p{N}@._/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?![\p{L}\p{N}_-])/giu,
];

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalize = (text: string) => text.replace(APOSTROPHES, 'ʻ').replace(/\s+/gu, ' ').trim().toLowerCase();
const wordSource = (word: string) => escapeRegExp(word).replace(APOSTROPHES, APOSTROPHE_CLASS);

type Pattern = { regex: RegExp; specificity: number; normalized: string };

/** Выражение варианта и длина его постоянной части (основа последнего слова): чем длиннее, тем точнее вариант. */
function patternOf(variant: string, locale: Locale): Pattern | null {
  const words = variant.trim().split(/\s+/u).filter((word) => word !== '');
  const last = words.pop();
  if (!last) return null;
  let base = last;
  let ending = '';
  if (last.length >= STEM_MIN) {
    if (CYRILLIC_WORD.test(last)) {
      const stem = last.replace(/[аеёиоуыэюяьй]+$/iu, '');
      base = stem.length >= STEM_MIN ? stem : last;
      ending = `\\p{L}{0,${ENDING_MAX}}`;
    } else if (locale === 'uz') {
      ending = `(?:\\p{L}|${NON_LETTER_APOSTROPHE}(?=\\p{L})){0,${ENDING_MAX}}`;
    } else {
      ending = `(?:${NON_LETTER_APOSTROPHE}s|es|s)?`;
    }
  }
  const source = [...words.map(wordSource), wordSource(base) + ending].join('\\s+');
  return { regex: new RegExp(`${BEFORE}${source}${AFTER}`, 'giu'), specificity: [...words, base].join(' ').length, normalized: normalize(variant) };
}

type Candidate = GlossaryHit & { allowed: boolean; score: number };

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;

function withFirstLetterOf(term: string, found: string): string {
  const first = found.charAt(0);
  return first !== first.toLowerCase() ? term.charAt(0).toUpperCase() + term.slice(1) : term;
}

/** Запрещённые варианты глоссария в тексте языка locale, по порядку в тексте, без пересечений. */
export function matchGlossary(text: string, locale: Locale, terms: readonly GlossaryTerm[]): GlossaryHit[] {
  if (text === '' || terms.length === 0) return [];
  const addresses = ADDRESSES.flatMap((regex) => [...text.matchAll(regex)].map((m) => ({ start: m.index, end: m.index + m[0].length })));
  const candidates: Candidate[] = [];
  for (const term of terms) {
    const target = term.terms[locale]?.trim() || null;
    const variants = [
      ...(term.forbidden[locale] ?? []).map((variant) => ({ variant, allowed: false })),
      ...[...(term.allowed[locale] ?? []), ...(target ? [target] : [])].map((variant) => ({ variant, allowed: true })),
    ];
    for (const { variant, allowed } of variants) {
      const pattern = patternOf(variant, locale);
      if (!pattern) continue;
      for (const match of text.matchAll(pattern.regex)) {
        const span = { start: match.index, end: match.index + match[0].length };
        if (addresses.some((address) => overlaps(address, span))) continue;
        const exact = normalize(match[0]) === pattern.normalized;
        candidates.push({
          ...span,
          termId: term.termId,
          found: match[0],
          replacement: exact && target ? withFirstLetterOf(target, match[0]) : null,
          allowed,
          score: pattern.specificity + (exact ? 1000 : 0),
        });
      }
    }
  }
  // Из пересекающихся совпадений побеждает длинное, затем точное, при равенстве допустимое (правила в начале файла).
  const length = (candidate: Candidate) => candidate.end - candidate.start;
  const ranked = candidates.map((candidate, order) => ({ candidate, order }));
  ranked.sort(
    (a, b) =>
      length(b.candidate) - length(a.candidate) ||
      b.candidate.score - a.candidate.score ||
      Number(b.candidate.allowed) - Number(a.candidate.allowed) ||
      a.order - b.order,
  );
  const accepted: Candidate[] = [];
  for (const { candidate } of ranked) if (!accepted.some((other) => overlaps(other, candidate))) accepted.push(candidate);
  return accepted
    .filter((candidate) => !candidate.allowed)
    .sort((a, b) => a.start - b.start)
    .map(({ start, end, termId, found, replacement }) => ({ start, end, termId, found, replacement }));
}

type DocNode = { type?: unknown; attrs?: Record<string, unknown>; content?: unknown[]; text?: unknown; marks?: { type?: unknown }[] };

/**
 * Текст строки узлов: текстовые узлы подряд, перевод строки одним знаком. Текст с отметкой code заменён пробелами той же
 * длины: границы совпадений остаются границами в тексте блока, а термин в коде и на стыке с кодом не находится.
 */
function inlineText(content: readonly unknown[] | undefined): string {
  let out = '';
  for (const child of content ?? []) {
    const node = child as DocNode;
    if (node.type === 'hardBreak') out += '\n';
    else if (node.type === 'text' && typeof node.text === 'string') out += (node.marks ?? []).some((mark) => mark.type === 'code') ? ' '.repeat(node.text.length) : node.text;
  }
  return out;
}

/**
 * Запрещённые варианты в документе с идентификатором блока, по порядку обхода. Границы считаются по тексту блока
 * (inlineText): у абзаца и заголовка свой идентификатор, в том числе внутри шагов, списков, предупреждений и ячеек;
 * подпись изображения и название видео относятся к своему блоку, заголовок сворачиваемого блока к нему самому. Не
 * ищутся: блок кода, текст с отметкой code, адреса ссылок, описание изображения для незрячих, повторно используемые
 * блоки (их текст живёт в своей статье).
 */
export function glossaryInDoc(doc: SolutionDoc, locale: Locale, terms: readonly GlossaryTerm[]): (GlossaryHit & { blockId: string })[] {
  const out: (GlossaryHit & { blockId: string })[] = [];
  const add = (blockId: unknown, text: unknown) => {
    if (typeof blockId !== 'string' || typeof text !== 'string' || text === '') return;
    for (const hit of matchGlossary(text, locale, terms)) out.push({ ...hit, blockId });
  };
  const walk = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const node = value as DocNode;
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        add(node.attrs?.id, inlineText(node.content));
        return;
      case 'codeBlock':
      case 'reusableBlock':
      case 'articleLink':
        return;
      case 'image':
        add(node.attrs?.id, node.attrs?.caption);
        return;
      case 'video':
        add(node.attrs?.id, node.attrs?.title);
        return;
      case 'details': {
        const [summary, ...rest] = node.content ?? [];
        add(node.attrs?.id, inlineText((summary as DocNode | undefined)?.content));
        rest.forEach(walk);
        return;
      }
      default:
        (node.content ?? []).forEach(walk);
    }
  };
  doc.blocks.forEach(walk);
  return out;
}
