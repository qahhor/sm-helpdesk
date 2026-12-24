import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { sql } from 'drizzle-orm';
import { expect, vi } from 'vitest';
import { withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import * as batch from '@/modules/hdc/search/batch';
import { FOLD_WEIGHT, mergeRanked } from '@/modules/hdc/search/rank';
import type { SearchResult } from '@/modules/hdc/search/types';
import { solutionDocId } from '@/modules/hdk/api/search-docs';
import { suggestForClient } from '@/modules/hdk/api/suggest';
import * as search from '@/modules/hdk/core/search';
import { isListedType, SEARCH_LIST_LIMIT, SUGGEST_MAX, TRIGRAM_MIN_SIMILARITY } from '@/modules/hdk/pref';
import { isConfident, rankHits } from '@/modules/hdk/ranking';
import { compareSuggestions, QUERIES, suggestionCase } from './suggest-load';

type Client = Parameters<typeof suggestForClient>[0];
type Attempt = ReturnType<typeof attemptKey>;
const size = 1000;
const slots = 4;

export function attemptKey(attempt: number) {
  if (!Number.isInteger(attempt) || attempt < 0 || attempt >= size) throw new Error('Номер вне парной серии');
  return {
    attempt, group: 1 + attempt % QUERIES.length, suffix: attempt % 13,
    locale: suggestionCase(attempt).locale, slot: attempt % slots,
  };
}

export function checkAttempts<T extends Attempt>(rows: T[]) {
  if (rows.length !== size) throw new Error('Неполная парная серия');
  const ordered = [...rows].sort((a, b) => a.attempt - b.attempt);
  for (const [i, row] of ordered.entries()) {
    const key = attemptKey(i);
    if (row.attempt !== i || row.group !== key.group || row.suffix !== key.suffix || row.locale !== key.locale || row.slot !== key.slot)
      throw new Error('Пропуск, дубликат или подмена попытки ' + i);
  }
  return ordered;
}

// Номер из seedBulkSolutions не зависит от UUID, последовательности и других данных базы.
function syntheticNumber(title: string) {
  const match = /\((\d+)\)$/.exec(title);
  if (!match) throw new Error('Статья вне синтетического набора');
  return Number(match[1]);
}

export function traceCandidates(locales: readonly Locale[], hits: search.SearchHit[], sources: search.SearchSources[], queryText = '') {
  if (hits.length !== sources.length) throw new Error('Неполная трассировка списков');
  const ranked = rankHits(hits.filter(h => isListedType(h.type)), { exact: null, moduleId: null, locales, queryText, limit: Infinity });
  const top = ranked.slice(0, SUGGEST_MAX).map(({ articleId, locale, part, number, title, score }) =>
    ({ articleId, example: syntheticNumber(title), number, locale, part, score }));
  const candidates = hits.map((hit, i) => {
    const { articleId, locale, part, lists, allWords, distance, rrf } = hit;
    if (hit.audience !== 'clients' || hit.type !== 'solution' || !locales.includes(locale))
      throw new Error('Кандидат вне разрешённой выборки');
    const source = sources[i]!;
    const { wordRank, wordPart, vectorRank, vectorPart, trigramRank } = source;
    const best = wordRank !== null && (vectorRank === null || wordRank <= vectorRank) ? wordPart : vectorPart ?? 0;
    if (![wordRank, vectorRank, trigramRank].filter(r => r !== null).every(r => Number.isInteger(r) && r! > 0)
      || [wordRank, vectorRank, trigramRank].filter(r => r !== null).length !== lists
      || (wordRank === null) !== (wordPart === null) || (vectorRank === null) !== (vectorPart === null)
      || !Number.isInteger(part) || part !== best) throw new Error('Не подтверждены список или часть');
    const position = 1 + ranked.findIndex(r => r.articleId === articleId && r.locale === locale);
    const confident = isConfident(hit);
    const reason = source.indexRank != null && wordRank === null ? 'displaced' :
      !confident ? 'threshold' : !position ? 'translation' : position > SUGGEST_MAX ? 'limit' : 'shown';
    return { articleId, example: syntheticNumber(hit.title), locale, part, ...source, lists, allWords, distance, rrf,
      confident, position: position || null, reason };
  }).sort((a, b) => a.example - b.example || a.locale.localeCompare(b.locale) || a.part - b.part);
  return { candidates, top };
}

// Весь тестовый набор известен. Отсутствие строки под правами клиента останавливает сверку.
async function visibleExamples(client: Client) {
  const docs = await withActor(client.actor, tx => tx.execute<{ ref_id: string; locale: Locale; part: number; title: string }>(sql`
    select ref_id, locale, part, title from hdk_search_documents
     where kind = 'article' and audience = 'clients' and article_type = 'solution'
     order by ref_id, locale, part`));
  return new Map(docs.rows.map(row => [solutionDocId(row.ref_id, row.locale, row.part), syntheticNumber(row.title)]));
}

export function checkWordParts(words: NonNullable<search.SearchQuery['words']>, ids: Set<string>,
  hits: search.SearchHit[], sources: search.SearchSources[]) {
  for (const [i, w] of words.entries()) {
    const source = sources[hits.findIndex(h => h.articleId === w.refId && h.locale === w.locale)];
    const kept = source?.wordPart === w.part && source?.wordRank === i + 1;
    const displaced = source?.indexRank != null && source.wordPart === null && source.wordRank === null;
    if (w.part === undefined || !Number.isSafeInteger(w.part) || w.part < 0 ||
        !ids.has(solutionDocId(w.refId, w.locale, w.part)) || !source || (!kept && !displaced) ||
        ('indexRank' in source && (source.indexPart !== w.part || source.indexRank !== i + 1))) {
      throw new Error('Часть или место словесного результата не подтверждены');
    }
  }
}

function traceIndex(results: SearchResult[], words: NonNullable<search.SearchQuery['words']>, visible: Map<string, number>) {
  const key = (id: string) => id.split('_', 2).join('_');
  const merged = mergeRanked(results.map(({ hits }, i) => ({ hits, weight: i ? FOLD_WEIGHT : 1, key })));
  return results.map(({ found, hits }, i) => ({
    source: i ? 'fold' : 'direct', found, truncated: found > hits.length,
    hits: hits.map(({ id, tokensMatched, layout }, j) => {
      const example = visible.get(id);
      if (example === undefined) throw new Error('Индекс вернул часть вне разрешённого набора клиента');
      const [articleId, locale, part = '0'] = id.split('_');
      const position = merged.indexOf(key(id)) + 1;
      const chosen = words.find(w => w.refId === articleId && w.locale === locale);
      const reason = !chosen ? position > SEARCH_LIST_LIMIT ? 'limit' : 'filtered'
        : chosen.part !== Number(part) ? 'otherPart' : 'selected';
      return { articleId, example, locale, part: Number(part), rank: j + 1, position, tokensMatched, layout: !!layout, reason };
    }),
  }));
}

type Pair = Attempt & {
  counts: ReturnType<typeof compareSuggestions>;
  sql: ReturnType<typeof traceCandidates>;
  ts: ReturnType<typeof traceCandidates>;
  index: ReturnType<typeof traceIndex>;
};
type Context = { key: Attempt; index?: SearchResult[]; pair?: Pair };

/** Без измерения скорости. Основной путь один раз пишет исход, контрольный SQL
 * видит того же актора, ту же транзакцию и вектор. Контекст не зависит от порядка завершения. */
async function collect(clients: Client[], visible: Map<string, number>[]) {
  const context = new AsyncLocalStorage<Context>();
  const read = search.hybridSearchTx;
  const readBatch = batch.readBatch;
  const examples = new Map<number, number>();
  const index = vi.spyOn(batch, 'readBatch').mockImplementation(async (...args) => {
    const ctx = context.getStore();
    if (!ctx || ctx.index || args[0].name !== 'typesense' || args[2][0]?.collection !== 'solutions')
      throw new Error('Нет однозначного запроса к индексу');
    const response = await readBatch(...args);
    if (response.kind !== 'ids' || !response.results.length) throw new Error('Отказ индекса в парной серии');
    ctx.index = response.results;
    return response;
  });
  const observe = vi.spyOn(search, 'hybridSearchTx').mockImplementation(async (tx, query) => {
    const ctx = context.getStore();
    if (!ctx?.index || ctx.pair || !query.words || !query.vector) throw new Error('Нет однозначной пары или включён откат');
    const { attempt, slot, group, locale } = ctx.key;
    if (query.text !== suggestionCase(attempt).text || query.locales[0] !== locale) throw new Error('Перепутаны попытки');
    const tsSources: search.SearchSources[] = [];
    const pgSources: search.SearchSources[] = [];
    const ts = await read(tx, query, tsSources);
    const pg = await read(tx, { ...query, words: undefined }, pgSources);
    const counts = compareSuggestions(query.locales, pg, ts, query.words, tsSources, query.text);
    checkWordParts(query.words, new Set(ctx.index.flatMap(result => result.hits.map(hit => hit.id))), ts, tsSources);
    ctx.pair = {
      ...ctx.key, counts, index: traceIndex(ctx.index, query.words, visible[slot]!),
      sql: traceCandidates(query.locales, pg, pgSources, query.text), ts: traceCandidates(query.locales, ts, tsSources, query.text),
    };
    if (counts.dropped || counts.missingParts) throw new Error('Потеря перевода под RLS или неизвестная часть');
    // Один пример на шаблон. В журнале только численное сходство заголовка.
    if (counts.sqlLexicalPair && !examples.has(group)) {
      const sample = pg.find(h => h.lists === 2 && h.distance === null)!;
      const score = await tx.execute<{ sim: number }>(sql`
        select case when char_length(t) >= char_length(qt) then word_similarity(qt, t) else word_similarity(t, qt) end as sim
          from (select title_key as t, case when locale = 'uz' then lower(app.hdk_search_text('uz', ${query.text}))
                                          else lower(${query.text}::text) end as qt
                  from hdk_search_documents
                 where kind = 'article' and ref_id = ${sample.articleId}::uuid and locale = ${sample.locale} and part = 0) d`);
      const similarity = Number(score.rows[0]?.sim);
      expect(similarity).toBeGreaterThanOrEqual(TRIGRAM_MIN_SIMILARITY);
      examples.set(group, similarity);
    }
    return ts;
  });
  const pairs: Pair[] = [];
  try {
    const attempts = Array.from({ length: size }, (_, i) => attemptKey(i));
    for (let i = 0; i < size; i += slots) {
      const calls = attempts.slice(i, i + slots).map(key => {
        const ctx: Context = { key };
        return context.run(ctx, async () => {
          const reply = await suggestForClient(clients[key.slot]!, { ...suggestionCase(key.attempt), sessionId: randomUUID() });
          if (!ctx.pair || reply.limited || reply.items.some(item => item.exact)) throw new Error('Нет пары, лимит или сигнатура');
          expect(reply.items.map(item => item.number)).toEqual(ctx.pair.ts.top.map(item => item.number));
          pairs.push(ctx.pair);
        });
      });
      const done = await Promise.allSettled(calls);
      for (const result of done) if (result.status === 'rejected') throw result.reason;
    }
    expect(index).toHaveBeenCalledTimes(size);
    expect(observe).toHaveBeenCalledTimes(size);
    return { pairs: checkAttempts(pairs), examples };
  } finally {
    index.mockRestore();
    observe.mockRestore();
  }
}

export async function profileSuggestionPairs(clients: Client[], build: string, startRepeat: () => void) {
  const { logProfile } = await import('./srch1-profile');
  expect(clients).toHaveLength(slots);
  const visible = await Promise.all(clients.map(visibleExamples));
  const snapshot = createHash('sha256').update(JSON.stringify(visible.map(docs => [...docs]))).digest('hex').slice(0, 16);
  const dir = process.env.PERF_PAIRS_DIR || join(tmpdir(), 'srch1-pairs');
  mkdirSync(dir, { recursive: true });
  const previous: string[] = [];
  for (const repeat of [1, 2]) {
    startRepeat();
    const { pairs, examples } = await collect(clients, visible);
    const unstable: number[] = [];
    const lines = pairs.map(pair => {
      const key = JSON.stringify([pair.sql.top, pair.ts.top]);
      if (repeat === 2 && key !== previous[pair.attempt]) unstable.push(pair.attempt);
      previous[pair.attempt] = key;
      return JSON.stringify({ build, snapshot, repeat, ...pair });
    });
    const file = 'pairs-' + build + '-' + snapshot + '-' + repeat + '.jsonl.gz';
    const compressed = gzipSync(lines.join('\n') + '\n');
    writeFileSync(join(dir, file), compressed, { flag: 'wx' });
    const sha256 = createHash('sha256').update(compressed).digest('hex');
    const different = pairs.filter(p => p.counts.sqlOnly || p.counts.tsOnly);
    const texts = (rows: Pair[]) => new Set(rows.map(p => p.group + ':' + p.suffix)).size;
    const combinations = (rows: Pair[]) => new Set(rows.map(p => p.group + ':' + p.suffix + ':' + p.locale)).size;
    expect([texts(pairs), combinations(pairs)]).toEqual([104, 208]);
    logProfile({ build, snapshot, repeat, file, sha256, indexed: pairs.length, partsVerified: true,
      texts: texts(pairs), combinations: combinations(pairs), differentTexts: texts(different),
      differentCombinations: combinations(different), unstableTop: repeat === 2 ? unstable : null });
    for (const subset of ['ru', 'uz', 'all', ...QUERIES.map((_, i) => i + 1)]) {
      const totals: Record<string, number> = {};
      for (const sample of pairs) {
        if (subset !== 'all' && subset !== sample.locale && subset !== sample.group) continue;
        for (const [key, value] of Object.entries(sample.counts)) totals[key] = (totals[key] ?? 0) + value;
      }
      const label = typeof subset === 'number' ? { group: subset, sampleSimilarity: examples.get(subset) } : { locale: subset };
      logProfile({ build, snapshot, repeat, ...label, ...totals, droppedUnit: 'articleId+locale', partsVerified: true });
      expect(totals.count).toBe(subset === 'all' ? size : subset === 'ru' ? 666 : subset === 'uz' ? 334 : 125);
      expect(totals.tsEmpty).toBe(totals.tsNoCandidates! + totals.tsFiltered! + totals.tsBelowThreshold!);
      expect(totals.tsEmpty! - totals.sqlEmpty!).toBe(totals.sqlOnly! - totals.tsOnly!);
    }
  }
}
