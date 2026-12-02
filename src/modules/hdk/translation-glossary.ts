import type { Locale } from '@/i18n/locales';
import type { SolutionDoc } from './doc-schema';
import { type GlossaryTerm, glossaryInDoc, matchGlossary } from './glossary-match';
import type { Segment } from './translation';

// Глоссарий в переводе (веха K5, поток А, задача 4; KB-40, SK3 шаг 2; решение 6 плана K5, решение владельца 0245).
// Чистые функции без базы. В модель уходят только термины, найденные в кусках оригинала (до 40 пар "термин языка
// оригинала = термин языка перевода"), и запрещённые варианты языка перевода; пояснения глоссария не уходят. Куски
// перевода уже без кода (textSegments), адреса внутри текста не ищет matchGlossary. После перевода код сверяет блоки:
// термин есть в блоке оригинала, а термина языка перевода в том же блоке перевода нет: предупреждение у блока, не
// запрет публикации.

/** Пара глоссария для входа перевода: термин языка оригинала, термин языка перевода, чего избегать. */
export type GlossaryPair = { from: string; to: string; avoid: readonly string[] };

/** Предел пар во входе перевода. */
export const GLOSSARY_PAIRS_MAX = 40;

const clean = (values: readonly (string | undefined)[]) => [...new Set(values.map((value) => value?.trim() ?? '').filter((value) => value !== ''))];

/**
 * Термин как "запрещённые" формы одного языка: matchGlossary находит любую из них с окончаниями и вне адресов. Так
 * ищется само присутствие термина: термин, его допустимые и (для языка оригинала) запрещённые варианты.
 */
function presence(term: GlossaryTerm, locale: Locale, withForbidden: boolean): GlossaryTerm | null {
  const forms = clean([term.terms[locale], ...(term.allowed[locale] ?? []), ...(withForbidden ? (term.forbidden[locale] ?? []) : [])]);
  return forms.length === 0 ? null : { termId: term.termId, terms: {}, allowed: {}, forbidden: { [locale]: forms }, note: null };
}

/** Пары для входа перевода: термины, найденные в кусках оригинала, у которых есть термин языка перевода. */
export function glossaryForSegments(segments: readonly Segment[], from: Locale, to: Locale, terms: readonly GlossaryTerm[]): GlossaryPair[] {
  const candidates = terms.filter((term) => term.terms[from]?.trim() && term.terms[to]?.trim());
  const probes = candidates.map((term) => presence(term, from, true)).filter((probe): probe is GlossaryTerm => probe !== null);
  const found = new Set<string>();
  for (const segment of segments) for (const hit of matchGlossary(segment.text, from, probes)) found.add(hit.termId);
  return candidates
    .filter((term) => found.has(term.termId))
    .slice(0, GLOSSARY_PAIRS_MAX)
    .map((term) => ({ from: term.terms[from]!.trim(), to: term.terms[to]!.trim(), avoid: clean(term.forbidden[to] ?? []) }));
}

/**
 * Блоки верхнего уровня, где термин есть в оригинале (source: версия, с которой переводили), а в том же блоке перевода
 * нет ни термина языка перевода, ни его допустимого варианта. Блока нет в переводе: сверять нечего.
 */
export function glossaryMismatches(source: SolutionDoc, translation: SolutionDoc, from: Locale, to: Locale, terms: readonly GlossaryTerm[]): { blockId: string; termId: string }[] {
  const candidates = terms.filter((term) => term.terms[from]?.trim() && term.terms[to]?.trim());
  if (candidates.length === 0) return [];
  const fromProbes = candidates.map((term) => presence(term, from, true)).filter((probe): probe is GlossaryTerm => probe !== null);
  const toProbes = new Map(candidates.map((term) => [term.termId, presence(term, to, false)]));
  const translated = new Map(translation.blocks.map((block) => [block.attrs.id, block]));
  const out: { blockId: string; termId: string }[] = [];
  for (const block of source.blocks) {
    const target = translated.get(block.attrs.id);
    if (!target) continue;
    const inSource = new Set(glossaryInDoc({ version: 1, blocks: [block] }, from, fromProbes).map((hit) => hit.termId));
    for (const termId of inSource) {
      const probe = toProbes.get(termId);
      if (probe && glossaryInDoc({ version: 1, blocks: [target] }, to, [probe]).length === 0) out.push({ blockId: block.attrs.id, termId });
    }
  }
  return out;
}
