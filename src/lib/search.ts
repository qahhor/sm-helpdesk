import { foldText } from './search-fold';
import { searchFeatures } from './search-features';
import { normalize } from './search-words';

export type SearchProfile = 'text' | 'name' | 'literal';
export const SEARCH_LENGTH = 256;
export const SOUND_RANK = 7;
export const cleanQuery = (value: string) => value.trim().slice(0, SEARCH_LENGTH).normalize('NFC').replace(/\s+/gu, ' ');
const en = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.-=";
const ru = 'ёйцукенгшщзхъфывапролджэячсмитьбю-=';
// Физические позиции KBDUZB, в том числе минус и равно.
const uz = 'ёйцукенгшўзхъфқвапролджэячсмитьбюғҳ';
const alphabet = /^[\p{L}‘’ʻʼ`'´]+$/u;
// Точка на месте «ю» и запятая на месте «б» допустимы в текстовом поле.
// Адреса с явным протоколом, почта, версии и коды сохраняются. Поля адресов используют literal.
const technical = /[\d@/:_%\\]|^www\.|\w-\w/iu;

export function layoutVariants(input: string): string[] {
  if (!searchFeatures.keyboard) return [];
  const q = cleanQuery(input);
  const variants = new Set<string>();
  for (const cyr of [ru, uz]) {
    const converted = q.split(' ').map((word) => {
      if (technical.test(word) || word.length < 3 || !/\p{L}/u.test(word)) return word;
      const lower = word.toLowerCase();
      const [from, to] = /[а-яёўқғҳ]/u.test(lower) ? [cyr, en] : [en, cyr];
      let out = '';
      for (const ch of lower) {
        const pos = from.indexOf(ch);
        if (pos === -1) return word;
        out += to[pos];
      }
      return out;
    }).join(' ');
    if (converted !== q) variants.add(converted);
  }
  return [...variants];
}

const digits = '01230120022455012623010202';
/** Классический Soundex. H и W не разделяют одинаковые согласные. */
export function soundex(word: string): string {
  const letters = word.toUpperCase();
  if (!/^[A-Z]+$/.test(letters)) return '';
  let code = letters[0]!;
  let previous = digits[letters.charCodeAt(0) - 65];
  for (let i = 1; i < letters.length && code.length < 4; i++) {
    if (letters[i] === 'H' || letters[i] === 'W') continue;
    const digit = digits[letters.charCodeAt(i) - 65];
    if (digit !== '0' && digit !== previous) code += digit;
    previous = digit;
  }
  return code.padEnd(4, '0');
}

export function nameCodes(value: string): string[] {
  const codes = new Set<string>();
  for (const token of value.normalize('NFC').split(/[\s"«»(),]+/u)) {
    if (!alphabet.test(token) || token.replace(/\P{L}/gu, '').length < 4) continue;
    for (const text of [token, foldText(token)]) {
      const code = soundex(text);
      if (code) codes.add(code);
    }
  }
  return [...codes];
}

/** Ограниченное расстояние с перестановкой соседей. Длинные слова и реквизиты не исправляем. */
export function typoMatch(candidate: string, term: string): boolean {
  if (candidate === term) return true;
  const limit = term.length < 4 ? 0 : term.length < 8 ? 1 : 2;
  if (!limit || term.length > 64 || Math.abs(candidate.length - term.length) > limit ||
      !alphabet.test(candidate) || !alphabet.test(term)) return false;
  let row = Array.from({ length: term.length + 1 }, (_, i) => i);
  let older = row;
  for (let i = 1; i <= candidate.length; i++) {
    const next = [i];
    let min = i;
    for (let j = 1; j <= term.length; j++) {
      let cost = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + Number(candidate[i - 1] !== term[j - 1]));
      if (i > 1 && j > 1 && candidate[i - 1] === term[j - 2] && candidate[i - 2] === term[j - 1]) cost = Math.min(cost, older[j - 2]! + 1);
      next.push(cost);
      min = Math.min(min, cost);
    }
    if (min > limit) return false;
    older = row;
    row = next;
  }
  return row[term.length]! <= limit;
}

/** Для целиком загруженных списков. Все слова обязательны, худшее совпадение задаёт группу. */
export function compileSearch(query: string, profile: SearchProfile = 'text') {
  const q = normalize(cleanQuery(query));
  const parts = q.split(' ').map((term) => {
    const literal = profile === 'literal' || !alphabet.test(term);
    return {
      term, folded: literal ? '' : foldText(term),
      layouts: profile === 'literal' ? [] : layoutVariants(term).map(normalize),
      codes: searchFeatures.soundex && profile === 'name' ? nameCodes(term) : [],
    };
  });
  return (text: string): number | null => {
    if (!q) return 0;
    const source = normalize(text.normalize('NFC')).replace(/\s+/gu, ' ').trim();
    if (source === q) return 0;
    if (source.startsWith(q)) return 1;
    let rank = 2;
    let folded: string | undefined;
    let words: string[] | undefined;
    let codes: string[] | undefined;
    for (const part of parts) {
      if (source.includes(part.term)) continue;
      if (part.folded && (folded ??= foldText(source)).includes(part.folded)) rank = Math.max(rank, 3);
      else if (part.layouts.some((v) => source.includes(v))) rank = Math.max(rank, 4);
      else if (part.folded && (words ??= source.split(/[^\p{L}\p{N}@._-]+/u)).some((w) => typoMatch(w, part.term))) rank = Math.max(rank, 5);
      else if (part.codes.some((code) => (codes ??= nameCodes(source)).includes(code))) rank = SOUND_RANK;
      else return null;
    }
    return rank;
  };
}

export function searchRank(text: string, query: string, profile: SearchProfile = 'text'): number | null {
  return compileSearch(query, profile)(text);
}

export function searchRows<T>(rows: readonly T[], query: string, label: (row: T) => string, profile: SearchProfile = 'text'): T[] {
  const rank = compileSearch(query, profile);
  return rows.flatMap((row) => {
    const score = rank(label(row));
    return score === null ? [] : [{row, score}];
  }).sort((a,b) => a.score - b.score).map(({row}) => row);
}
