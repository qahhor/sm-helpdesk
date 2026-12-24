import { cleanQuery, layoutVariants } from '@/lib/search';
import { foldText } from '@/lib/search-fold';
import type { ScopedKey, SearchReader, SearchSpec, SearchIds, SearchFallback } from './types';

// В KBDUZB на клавише минуса стоит ғ. Typesense воспринимает минус
// перед словом как исключение. Сравниваем слова на одинаковых позициях,
// чтобы оставить независимые минусы в реквизитах.
function withoutExclusions(variants: SearchSpec[]) {
  if (variants.length === 1 || !variants.some(({ q }) => /(?:^|\s)-/u.test(q))) return variants;
  const words = variants.map(({ q }) => cleanQuery(q).split(' '));
  const gha = words[0]!.map((_, i) => words.find(row => /^ғ/iu.test(row[i]!))?.[i]);
  const unsafe = (word: string, i: number) => word.startsWith('-') && gha[i] !== undefined;
  // В смешанном ФИО каждое прочтение соседнего слова может быть верным.
  // Сохраняем порядок и параметры первого совпавшего варианта.
  const seen = new Set<string>();
  return variants.flatMap((item, index) => {
    const row = words[index]!;
    const q = row.map((word, i) => unsafe(word, i) ? gha[i] : word).join(' ');
    if (seen.has(q)) return [];
    seen.add(q);
    return row.some(unsafe) ? [{ ...variants[1]!, q }] : [item];
  });
}

// Порядок исходных списков нужен для RRF. Исправления раскладки идут после прямых
// совпадений. Все страницы используют один ключ и один бюджет времени.
export async function readBatch(reader: SearchReader, scope: ScopedKey, specs: readonly SearchSpec[], timeoutMs: number): Promise<SearchIds | SearchFallback> {
  const deadline = performance.now() + timeoutMs;
  if (specs.length && reader.blocked?.(scope, specs)) return { kind: 'fallback', reason: 'breaker_open' };
  const groups = specs.map(spec => {
    const layouts = spec.queryBy.some((key) => /_(fold|codes)$/.test(key)) || spec.page ? [] : layoutVariants(spec.q);
    const variants = [spec, ...layouts.map((q) => ({ ...spec, q, numTypos: 0, dropTokensThreshold: 0 }))];
    return withoutExclusions(variants);
  });
  const entries = specs.flatMap((spec, index) => {
    const group = groups[index]!;
    // Исправление раскладки даёт строчные буквы. Для имени проверяем
    // также свёртку в уже запрошенном поле, с его фильтром и весом.
    if (!spec.page && spec.queryBy.length === 1 && spec.queryBy[0] === 'name_fold') {
      const source = specs.findIndex(raw => raw.collection === spec.collection && !raw.page &&
        raw.queryBy.includes('name') && foldText(raw.q) === spec.q);
      for (const variant of groups[source] ?? []) {
        if (variant === specs[source] || !/\p{Script=Cyrillic}/u.test(variant.q) || /[^\p{L} ]/u.test(variant.q)) continue;
        const q = foldText(variant.q);
        if (q && !group.some(item => item.q === q)) group.push({ ...spec, q, numTypos: 0, dropTokensThreshold: 0 });
      }
    }
    return group.map((item) => ({
      index, layout: item !== spec, spec: item, hits: new Map<string, SearchIds['results'][number]['hits'][number]>(), missing: 0,
    }));
  });
  let pending = entries;
  for (let page = 1; pending.length && page <= 8; page++) {
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) return { kind: 'fallback', reason: 'timeout' };
    const response = await reader.searchIds(scope, pending.map(({spec}) => page === 1 ? spec : {...spec, page}), { timeoutMs: remaining });
    if (response.kind === 'fallback') return response;
    if (response.results.length !== pending.length) return { kind: 'fallback', reason: 'invalid_response' };
    pending = pending.filter((entry, i) => {
      const {hits, found} = response.results[i]!;
      const before = entry.hits.size;
      for (const hit of hits) entry.hits.set(hit.id, entry.layout ? {...hit, layout:true} : hit);
      entry.missing = Math.max(0, found - entry.hits.size);
      return !entry.spec.page && entry.spec.perPage === 250 && entry.missing > 0 && entry.hits.size > before;
    });
  }
  return { kind: 'ids', results: specs.map((spec, i) => {
    const seen = new Set<string>();
    const rows = entries.filter((e) => e.index === i);
    // Typesense группирует части внутри одного запроса. После добавления
    // раскладок сохраняем то же правило до среза и расчёта веса списка.
    const translations = spec.collection === 'solutions' && spec.groupBy === 'article_id,locale';
    const hits = rows.flatMap((e) => [...e.hits.values()]).filter(({ id }) => {
      const key = translations ? id.replace(/^([^_]+_(?:ru|uz|en))_[1-9]\d{0,5}$/, '$1') : id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const found = hits.length + rows.reduce((sum, e) => sum + e.missing, 0);
    return {hits: spec.perPage < 250 ? hits.slice(0,spec.perPage) : hits, found};
  })};
}
