import type { Locale } from '@/i18n/locales';
import type { SearchHit } from './core/search';
import { type ArticleType, MODULE_BOOST, SEMANTIC_STRONG_DISTANCE, SUGGEST_MAX, type KbAudience } from './pref';

// Отбор подсказки (ТЗ 11.6, FR-SOL-08, 09, 10; план M5, решение 17). Чистая функция без базы.
// Точное совпадение сигнатуры показывается всегда и первым. Остальное только уверенное: документ нашёлся хотя бы в
// двух списках из трёх, или в нём есть все слова запроса (не меньше двух), или смысловое расстояние не больше 0.25.
// Решения того же модуля получают множитель 1.1. При равных очках и для переводов, и для разных статей сначала
// учитывается цепочка языков, затем полный заголовок у клиента, совпадение всех слов и номер. Не больше трёх разных решений.

/**
 * type: вид статьи (веха K4, поток Г): по нему подсказка клиента скрывает виды из UNLISTED_TYPES, а первая линия их
 * читает. part: лучшая часть статьи из гибридного поиска (решение 3 плана K4); у точного совпадения сигнатуры части
 * нет, помощник читает статью целиком.
 */
export type ExactHit = { articleId: string; locale: Locale; moduleId: string | null; audience: KbAudience; number: number; slug: string; title: string; type?: ArticleType };
export type RankedHit = ExactHit & { exact: boolean; score: number; part?: number };

export const isConfident = (hit: SearchHit): boolean => hit.lists >= 2 || hit.allWords || (hit.distance !== null && hit.distance <= SEMANTIC_STRONG_DISTANCE);

export function rankHits(hits: readonly SearchHit[], opts: { exact: ExactHit | null; moduleId: string | null; locales: readonly Locale[]; limit?: number; queryText?: string }): RankedHit[] {
  const order = (locale: Locale) => {
    const at = opts.locales.indexOf(locale);
    return at < 0 ? opts.locales.length : at;
  };
  // FTS может отбросить «не» и not. В клиентской подсказке предпочитаем полный
  // заголовок на запрошенном языке, сохраняя отрицания, знаки и ведущие нули.
  const query = opts.queryText?.trim().toLowerCase();
  type Candidate = { hit: SearchHit; score: number; sameTitle: boolean };
  const compare = (a: Candidate, b: Candidate) =>
    b.score - a.score || order(a.hit.locale) - order(b.hit.locale) ||
    Number(b.sameTitle) - Number(a.sameTitle) ||
    Number(b.hit.allWords) - Number(a.hit.allWords) || a.hit.number - b.hit.number || a.hit.part - b.hit.part;
  const best = new Map<string, Candidate>();
  for (const hit of hits) {
    if (hit.articleId === opts.exact?.articleId || !isConfident(hit)) continue;
    const score = hit.rrf * (opts.moduleId !== null && hit.moduleId === opts.moduleId ? MODULE_BOOST : 1);
    const sameTitle = !!query && hit.locale === opts.locales[0] && hit.title.trim().toLowerCase() === query;
    const ranked = { hit, score, sameTitle };
    const prev = best.get(hit.articleId);
    if (!prev || compare(ranked, prev) < 0) best.set(hit.articleId, ranked);
  }
  const rest = [...best.values()].sort(compare).map(({ hit, score }): RankedHit => ({
    articleId: hit.articleId, locale: hit.locale, moduleId: hit.moduleId, audience: hit.audience, number: hit.number,
    slug: hit.slug, title: hit.title, type: hit.type, exact: false, score, part: hit.part,
  }));
  const head: RankedHit[] = opts.exact ? [{ ...opts.exact, exact: true, score: Number.POSITIVE_INFINITY }] : [];
  return [...head, ...rest].slice(0, opts.limit ?? SUGGEST_MAX);
}
