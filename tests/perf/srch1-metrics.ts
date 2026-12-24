import { AsyncLocalStorage } from 'node:async_hooks';
import { collectPalette, type PaletteSource } from '@/app/api/agent/palette/collect';
import type { PaletteKind } from '@/lib/palette';
import type { SearchCollection, SearchFallback, SearchIds } from '@/modules/hdc/search/types';
import type { ConnectionMark } from '../integration/helpers/bulk';

// В каждой тысяче меняем остаток с шагом, взаимно простым с 1000. Статус и видимость в seedBulkTickets
// зависят от остатка. Начинаем с номера из контрольного поиска клиента.
export function pilotOwnNumbers(tickets: number) {
  return Array.from({ length: tickets / 1000 }, (_, i) => 1000 * i + 1 + (41 + i * 37) % 1000);
}

type GroupTiming = {
  kind: PaletteKind;
  wait?: number;
  load?: number;
  queries: number;
  searchIds: number[];
  failures: string[];
  error?: boolean;
  unavailable?: boolean;
  reason?: 'source500' | 'total950' | 'error' | 'notStarted';
};

type Sample = {
  palette?: GroupTiming[];
  ms: number;
  spans?: { stage: string; fromMs: number; ms: number; pool?: ConnectionMark['pool']; connection?: number }[];
  origin?: number;
  stages?: Record<string, number>;
  queries: number;
  returnedMs?: number;
  first?: number;
  empty?: boolean;
  fallback?: boolean;
  indexFailure?: boolean;
  indexReason?: SearchFallback['reason'];
  indexSuccesses: number;
  sqlSupplement?: boolean;
  timeout?: boolean;
  poolTimeout?: boolean;
  unavailable?: boolean;
  limited?: boolean;
  error?: boolean;
  indexed?: boolean;
};

const current = new AsyncLocalStorage<Sample>();
// Одновременно работают до трёх источников. Общий запрос учитываем у запустившей его группы один раз.
const activeGroup = new AsyncLocalStorage<GroupTiming>();

/** Внутри одного вызова суммируем повторы одного этапа, например ожидания соединения. */
export function recordStage(stage: string, ms: number, localInterval: boolean | ConnectionMark = true) {
  if (stage === 'searchIds') activeGroup.getStore()?.searchIds.push(ms);
  const sample = current.getStore();
  if (!sample) return;
  sample.stages ??= {};
  sample.stages[stage] = (sample.stages[stage] ?? 0) + ms;
  // Отдельные счётчики квот пришли из одной команды SQL. Часы сервера
  // не привязаны к началу попытки, поэтому длительности остаются только в stages.
  if (localInterval && stage !== 'perUser' && stage !== 'perOrg' && sample.spans && sample.origin !== undefined) {
    const mark = typeof localInterval === 'object' ? localInterval : undefined;
    const fromMs = (mark?.started ?? performance.now() - ms) - sample.origin;
    sample.spans.push({ stage, fromMs, ms, ...(mark && { pool: mark.pool, connection: mark.connection }) });
  }
}

export function recordSql(event?: 'pool_timeout') {
  const sample = current.getStore();
  if (!sample) return;
  if (event === 'pool_timeout') {
    sample.timeout = true;
    sample.poolTimeout = true;
  } else {
    sample.queries++;
    const group = activeGroup.getStore();
    if (group) group.queries++;
  }
}

// На один пользовательский вызов может приходиться несколько поисков. Считаем долю вызовов
// с откатом, в том числе при открытом выключателе и дополнении неполной выдачи в SQL.
export function recordBatch(collection: SearchCollection | undefined, result: SearchIds | SearchFallback, numericSupplement = false) {
  const sample = current.getStore();
  if (!sample) return;
  sample.indexed = true;
  if (result.kind === 'fallback') {
    activeGroup.getStore()?.failures.push(`${collection}.${result.reason}`);
    sample.fallback = true;
    sample.indexFailure = true;
    sample.indexReason ??= result.reason;
    if (result.reason === 'timeout') sample.timeout = true;
    return;
  }
  sample.indexSuccesses++;
  // Список слов для похожих идей намеренно ограничен первыми 20 местами.
  // Поиск в SQL нужен, когда пусты все варианты запроса.
  const onPartial = collection === 'tickets' || collection === 'orgs' || collection === 'people';
  const onEmpty = collection === 'ideas' || collection === 'orgs' || collection === 'people';
  if (numericSupplement || (onPartial && result.results.some(r => r.found > r.hits.length)) ||
      (onEmpty && result.results.every(r => !r.hits.length))) {
    sample.fallback = true;
    sample.sqlSupplement = true;
  }
}

/** Первый прогрев задаёт порядок конкретной выдачи. ID не включаем в журнал и текст ошибки. */
export function checkOrganizationIds() {
  const expected = new Map<string, string[]>();
  return (query: string, ids: string[]) => {
    const reference = expected.get(query);
    if (!ids.length || (reference && (reference.length !== ids.length || reference.some((id, i) => id !== ids[i])))) {
      throw new Error('Изменился состав или порядок организаций');
    }
    if (!reference) {
      if (new Set(ids).size !== ids.length) throw new Error('Организация повторяется в выдаче');
      expected.set(query, [...ids]);
    }
  };
}

/** Включаем подготовку источников. Не считаем пустые, запрещённые и опоздавшие группы первой выдачей. */
export async function timedPalette(sources: () => PaletteSource[]) {
  const start = performance.now();
  const ready = new Map<PaletteKind, number>();
  const started: Promise<unknown>[] = [];
  const inputs = sources();
  const timings: GroupTiming[] = inputs.map(({ kind }) => ({ kind, queries: 0, searchIds: [], failures: [] }));
  const wrapped = inputs.map<PaletteSource>(({ kind, load }, index) => ({
    kind,
    onFailure(reason) {
      timings[index]!.reason = reason === 'timeout' ? 'source500' : 'error';
    },
    load() {
      const timing = timings[index]!;
      const begin = performance.now();
      timing.wait = begin - start;
      const pending = activeGroup.run(timing, async () => {
        try {
          const page = await load();
          if (page?.items.length) ready.set(kind, performance.now() - start);
          return page;
        } catch (error) {
          timing.error = true;
          throw error;
        } finally {
          timing.load = performance.now() - begin;
        }
      });
      started.push(pending);
      return pending;
    },
  }));
  const signal = new AbortController().signal;
  const groups = await collectPalette(wrapped, signal);
  const sample = current.getStore();
  if (sample) {
    sample.returnedMs = performance.now() - start;
    sample.palette = timings;
    for (const t of timings) {
      t.unavailable = groups.some(g => g.kind === t.kind && g.unavailable);
      // В профиле сигнал не прерывается. Только общий срок может вернуть запущенную
      // группу недоступной до исхода её собственной гонки. Поздние ошибки пишем отдельно.
      if (t.unavailable) t.reason ??= t.wait === undefined ? 'notStarted' : 'total950';
    }
    const available = groups.flatMap(group => group.items.length ? [ready.get(group.kind)!] : []);
    if (available.length) sample.first = Math.min(...available);
    sample.empty = !available.length;
    sample.unavailable = groups.some(group => group.unavailable);
    if (timings.some(groupTimeout)) sample.timeout = true;
  }
  // Палитра уже вернула группы. До следующего вызова учитываем и SQL источников, опоздавших к сроку.
  await Promise.allSettled(started);
  return groups;
}

export function quantiles(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (p: number) => sorted[Math.ceil(sorted.length * p / 100) - 1]!;
  return { count: sorted.length, p50: at(50), p95: at(95), p99: at(99) };
}

function groupTimeout(t: GroupTiming) {
  return t.reason === 'source500' || t.reason === 'total950';
}

function paletteSummary(entries: GroupTiming[]) {
  return Object.fromEntries(Object.entries(Object.groupBy(entries, e => e.kind)).map(([kind, rows]) => {
    const timings = rows!;
    const failures = Object.groupBy(timings.flatMap(t => t.failures), reason => reason);
    return [kind, {
      wait: quantiles(timings.flatMap(t => t.wait ?? [])),
      load: quantiles(timings.flatMap(t => t.load ?? [])),
      searchIds: quantiles(timings.flatMap(t => t.searchIds)),
      sqlTotal: timings.reduce((sum, t) => sum + t.queries, 0),
      unavailable: timings.filter(t => t.unavailable).length,
      timeouts: timings.filter(groupTimeout).length,
      errors: timings.filter(t => t.error).length,
      failures: Object.fromEntries(Object.entries(failures).map(([reason, list]) => [reason, list!.length])),
    }];
  }));
}

export function summarize(samples: Sample[]) {
  const palette = samples.flatMap(sample => sample.palette ?? []);
  // Одна запись на вызов с отказом. Сбой индекса может быть скрыт успешным ответом из SQL.
  const paletteIncidents = samples.flatMap(sample => {
    const groups = sample.palette?.filter(t => t.unavailable || t.error || t.failures.length);
    return groups?.length ? [{ returnedMs: sample.returnedMs, groups }] : [];
  });
  const first = samples.flatMap(s => s.first === undefined ? [] : [s.first]);
  const fallback = samples.filter(s => s.fallback).length;
  const empty = samples.filter(s => s.empty).length;
  const subset = (test: (s: Sample) => boolean) => {
    const ms = samples.filter(test).map(s => s.ms);
    return ms.length ? quantiles(ms) : null;
  };
  const indexed = samples.filter(s => s.indexed).length;
  const indexFailures = samples.filter(s => s.indexFailure).length;
  const sqlSupplement = samples.filter(s => s.sqlSupplement).length;
  const indexOnly = subset(s => s.indexSuccesses > 0 && !s.indexFailure);
  const fallbackOnly = subset(s => !s.indexSuccesses && !!s.indexFailure);
  const mixedCalls = subset(s => s.indexSuccesses > 0 && !!s.indexFailure);
  const mode = !indexed ? 'postgres' : indexOnly?.count === samples.length ? 'typesense'
    : fallbackOnly?.count === samples.length ? 'fallback' : 'mixed';
  return {
    ...quantiles(samples.map(s => s.ms)),
    ...(palette.length ? { palette: paletteSummary(palette), paletteIncidents } : {}),
    first: first.length ? quantiles(first) : null,
    minQueries: Math.min(...samples.map(s => s.queries)),
    queries: Math.max(...samples.map(s => s.queries)),
    sqlTotal: samples.reduce((sum, s) => sum + s.queries, 0),
    mode, indexed, indexOnly, mixedCalls, fallbackOnly,
    indexSuccesses: samples.reduce((sum, s) => sum + s.indexSuccesses, 0),
    indexFailures, indexFailurePct: 100 * indexFailures / samples.length,
    sqlSupplement, sqlSupplementPct: 100 * sqlSupplement / samples.length,
    fallback, fallbackPct: 100 * fallback / samples.length,
    empty, emptyPct: 100 * empty / samples.length,
    timeouts: samples.filter(s => s.timeout).length,
    poolTimeouts: samples.filter(s => s.poolTimeout).length,
    unavailable: samples.filter(s => s.unavailable).length,
    errors: samples.filter(s => s.error).length,
    limited: samples.filter(s => s.limited).length,
  };
}

export type Summary = ReturnType<typeof summarize>;
export type Threshold = { limit: number; alarm?: number; indexed?: boolean | 'fallback' };

export function usesProvider(s: Summary, indexed: Threshold['indexed']) {
  if (!indexed) return s.indexed === 0;
  return s.indexed === s.count && (indexed === 'fallback'
    ? s.indexFailures === s.count && !s.indexSuccesses
    : s.indexFailures === 0 && s.indexOnly?.count === s.count);
}

export function passes(single: Summary, parallel: Summary, threshold: Threshold, requireMinimum = true) {
  return single.p95 <= threshold.limit && (threshold.alarm === undefined || parallel.p95 <= threshold.alarm)
    && [single, parallel].every(s => !s.errors && !s.limited && !s.poolTimeouts && usesProvider(s, threshold.indexed)
      && Number.isInteger(s.queries) && s.queries >= 1 && s.queries <= 25
      && (!requireMinimum || (Number.isInteger(s.minQueries) && s.minQueries >= 1 && s.minQueries <= s.queries
        && Number.isInteger(s.sqlTotal) && s.sqlTotal >= (s.count - 1) * s.minQueries + s.queries
        && s.sqlTotal <= (s.count - 1) * s.queries + s.minQueries)));
}

// Не сохраняем текст, параметры SQL или карточки. Доли считаем от всех попыток в данном режиме.
export async function measureCall(fn: () => Promise<unknown>, details = false) {
  const sample: Sample = { ms: 0, queries: 0, indexSuccesses: 0 };
  return current.run(sample, async () => {
    const started = performance.now();
    if (details) {
      sample.origin = started;
      sample.spans = [];
    }
    try {
      const result = await fn();
      const page = result as { items?: unknown[]; rows?: unknown[]; limited?: boolean; searchLimited?: boolean } | null;
      const rows = Array.isArray(result) ? result : page?.items ?? page?.rows;
      sample.limited = page?.limited || page?.searchLimited;
      sample.empty ??= !sample.limited && rows?.length === 0;
    } catch (error) {
      sample.error = true;
      if (error instanceof Error && /timeout|timed out/i.test(error.name + error.message)) sample.timeout = true;
    }
    const finished = performance.now();
    return { ...sample, ms: sample.returnedMs ?? finished - started, started, finished };
  });
}

export async function measureCalls(fn: (index: number) => Promise<unknown>, concurrency: number, runs = 40) {
  const samples: Sample[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < runs) {
      const index = next++;
      samples.push(await measureCall(() => fn(index)));
    }
  }));
  return summarize(samples);
}
