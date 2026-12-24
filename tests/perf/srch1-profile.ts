import { channel } from 'node:diagnostics_channel';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { PerformanceObserver, type PerformanceEntry } from 'node:perf_hooks';
import { basename } from 'node:path';
import { expect, vi } from 'vitest';
import { getAuthPool } from '@/db/auth-client';
import { getAppPool } from '@/db/client';
import { env } from '@/env';
import { searchFeatures } from '@/lib/search-features';
import { reindexCollection, SEARCH_COLLECTIONS } from '@/modules/hdc/api';
import * as batch from '@/modules/hdc/search/batch';
import { createBreaker } from '@/modules/hdc/search/breaker';
import { createPostgresReader } from '@/modules/hdc/search/postgres';
import { createTypesenseReader } from '@/modules/hdc/search/typesense';
import type { SearchCollection } from '@/modules/hdc/search/types';
import { setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import * as ranking from '@/modules/hdk/ranking';
import { registerSearch } from '@/worker/search';
import { countQueriesDuring, type ConnectionMark } from '../integration/helpers/bulk';
import { pools } from '../integration/helpers/db';
import { liveSearch, master, typesenseSkip, typesenseUrl } from '../integration/helpers/search';
import { completedCheck, observeResources, startSrch1Run } from './srch1-manifest';
import { measureCalls, quantiles, recordBatch, recordSql, recordStage } from './srch1-metrics';
import { measureSuggestLoad } from './suggest-load';

export const repeats = Number(process.env.PERF_REPEATS ?? 1);
export const withIndex = process.env.PERF_TYPESENSE !== '0' && typesenseSkip === null;

let manifest: {
  identity: ReturnType<typeof startSrch1Run>;
  settings: object;
  stop: ReturnType<typeof observeResources>;
  records: number;
  index?: { version?: string; documents: Record<string, number> };
  completed: NonNullable<ReturnType<typeof completedCheck>>[];
} | undefined;

function dataset() {
  const test = basename(expect.getState().testPath ?? '');
  if (test === 'srch1-picks.test.ts') return { test, organizations: 1000, collisions: 250 };
  if (test === 'srch1-fallback.test.ts') return { test, tickets: 100_005 };
  if (test === 'srch1-pg.test.ts' || test === 'srch1-mask.test.ts') {
    return { test, solutions: 1000, embeddings: 'stub',
      ideas: test === 'srch1-pg.test.ts' && process.env.PERF_HYBRID_ONLY === '1' ? 10_000 : 0 };
  }
  if (test === 'suggest-p95.test.ts') return { test, tickets: 200_000, solutions: 1000, embeddings: 'stub' };
  if (test === 'pilot-p95.test.ts' || test === 'suggest-diagnostics.test.ts') {
    const small = test === 'suggest-diagnostics.test.ts' || process.env.PERF_HYBRID_ONLY === '1';
    return { test, tickets: small ? 100_000 : 1_000_000, solutions: 1000, ideas: 10_000, votes: 500_000, embeddings: 'stub' };
  }
  return { test };
}

/** Без адресов тестового сервера, конфигурации подключения и переменных окружения целиком. */
export async function startProfile(profile: string, useIndex = withIndex) {
  if (!Number.isSafeInteger(repeats) || repeats < 1) throw new Error('PERF_REPEATS должен быть целым положительным числом');
  const identity = startSrch1Run('perf');
  setSearchForTests(createPostgresReader());
  const db = (await pools.root.query(`select current_setting('server_version') as postgres,
    (select extversion from pg_extension where extname = 'vector') as vector,
    (select extversion from pg_extension where extname = 'pg_trgm') as trgm,
    (select jsonb_build_object('count', count(*), 'last', max(name),
      'hash', encode(sha256(convert_to(string_agg(name || checksum, ',' order by name), 'UTF8')), 'hex'))
      from migrations.applied) as migrations,
    (select jsonb_object_agg(name, current_setting(name)) from pg_settings
      where name in ('max_connections', 'shared_buffers', 'work_mem', 'maintenance_work_mem', 'effective_cache_size',
                     'random_page_cost', 'effective_io_concurrency', 'jit', 'max_parallel_workers_per_gather')) as settings`)).rows[0];
  const pool = ({ options }: ReturnType<typeof getAppPool>) => ({
    max: options.max, connectMs: options.connectionTimeoutMillis, queryMs: options.query_timeout,
  });
  const settings = {
    clock: process.env.SRCH1_CLOCK === 'worker' ? 'worker' : 'timer',
    profile, repeats, dataset: dataset(),
    next: JSON.parse(readFileSync('node_modules/next/package.json', 'utf8')).version,
    vitest: JSON.parse(readFileSync('node_modules/vitest/package.json', 'utf8')).version,
    searchOnly: process.env.PERF_SRCH1_ONLY === '1', hybridOnly: process.env.PERF_HYBRID_ONLY === '1',
    requireIndex: process.env.HUB_REQUIRE_TYPESENSE === '1', skipThroughput: process.env.PERF_SKIP_THROUGHPUT === '1',
    suggestPairs: process.env.PERF_SUGGEST_PAIRS === '1', suggestFallback: process.env.PERF_SUGGEST_FALLBACK === '1',
    suggestDetails: process.env.PERF_SUGGEST_DETAILS === '1', suggestShift: Number(process.env.PERF_SUGGEST_SHIFT ?? 0),
    cpu: os.cpus()[0]?.model, cores: os.availableParallelism(), hostMemoryMiB: Math.round(os.totalmem() / 2 ** 20),
    app: pool(getAppPool()), auth: pool(getAuthPool()), ...db,
    pgImage: (process.env.PG_IMAGE ?? 'pgvector:pg18').split('/').at(-1), tmpfs: process.env.HUB_TEST_PG_TMPFS === '1',
    withIndex: useIndex, extended: env.SEARCH_EXTENDED_INDEX, ...searchFeatures,
  };
  manifest = { identity, settings, completed: [], stop: observeResources(useIndex), records: 0 };
  console.log('SRCH1', JSON.stringify({ ...identity, ...settings }));
  if (!withIndex && process.env.PERF_TYPESENSE !== '0') console.warn('Замеры Typesense пропущены, тестовый сервер недоступен');
  return identity.build;
}

export function resetProfile() {
  setSearchForTests(null);
  setSearchKeysForTests(null);
  if (manifest) {
    const { identity, settings, index, completed, stop, records } = manifest;
    manifest = undefined;
    const resources = stop();
    let unchanged = false;
    try {
      const current = startSrch1Run('perf');
      unchanged = identity.build === current.build && identity.revision === current.revision &&
        (!process.env.SRCH1_SERIES_FILE || identity.series === current.series);
      if (!unchanged) throw new Error('Исходники или серия SRCH1 изменились во время замера');
    } finally {
      console.log('SRCH1_MANIFEST', JSON.stringify({
        ...identity, settings, index, completed, records, resources, unchanged, ended: new Date().toISOString(),
      }));
    }
  }
}

/** Только пустой индекс одноразового тестового сервера. На повторах сохраняем ту же коллекцию. */
export async function indexProfile(collections: readonly SearchCollection[] = SEARCH_COLLECTIONS) {
  registerSearch();
  const live = await liveSearch();
  const start = performance.now();
  const sizes: Record<string, number> = {};
  for (const collection of collections) {
    const result = await reindexCollection({ type: 'system', job: 'perf' }, live.writer, collection, { audit: false });
    sizes[result.name] = result.documents;
  }
  const memory = await live.writer.memory();
  const debug = (await master('GET', '/debug')).body as { version?: string };
  if (manifest) manifest.index = { version: debug.version, documents: sizes };
  console.log('Typesense', JSON.stringify({
    version: debug.version, image: (process.env.TYPESENSE_IMAGE ?? 'typesense:30.2').split('/').at(-1),
    documents: sizes, seconds: (performance.now() - start) / 1000, memory,
  }));
  setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
  // Каждый повтор начинается со здорового состояния процесса. Сбой внутри повтора остаётся видимым
  // на всех последующих вызовах. База, коллекции и ключи между повторами не меняются.
  return {
    writer: live.writer,
    startRepeat() {
      setSearchForTests(profileReader(typesenseUrl, createBreaker()), live.writer);
    },
  };
}

// fetch заканчивается на заголовках либо ошибке сети. searchIds включает также чтение
// тела и проверку схемы. Открытый выключатель может вернуть отказ до обоих этапов.
export function profileReader(url: string, breaker: ReturnType<typeof createBreaker>) {
  const details = process.env.PERF_SUGGEST_DETAILS === '1';
  const reader = createTypesenseReader({ url, breaker, fetch: async (input, init) => {
    const start = performance.now();
    let response: Response;
    try {
      response = await fetch(input, init);
    } finally {
      recordStage('typesenseFetch', performance.now() - start);
      if (details) recordStage('networkTrips', 1, false);
    }
    // multi_search обрабатывает несколько списков за один проход. Время сервера
    // не привязано к часам генератора. Тело читаем один раз штатным методом.
    if (details && response.ok && typeof init?.body === 'string') {
      const { searches } = JSON.parse(init.body) as { searches: { query_by: string; num_typos: number }[] };
      const json = response.json.bind(response);
      response.json = async () => {
        const body = await json();
        searches.forEach(({ query_by, num_typos }, index) => {
          const ms = body?.results?.[index]?.search_time_ms;
          if (!Number.isFinite(ms) || ms < 0) return;
          const stage = query_by.includes('_fold') ? 'foldedServer' : num_typos === 0 ? 'layoutServer' : 'directServer';
          recordStage(stage, ms, false);
        });
        return body;
      };
    }
    return response;
  } });
  const search = reader.searchIds.bind(reader);
  reader.searchIds = async (...args) => {
    const start = performance.now();
    try {
      return await search(...args);
    } finally {
      recordStage('searchIds', performance.now() - start);
    }
  };
  return reader;
}

/** Следим за результатом логического запроса, включая общий тайм-аут нескольких страниц. */
export async function profileDuring<T>(fn: () => Promise<T>, timing?: (stage: string, ms: number, mark?: ConnectionMark) => void, details = false) {
  const read = batch.readBatch;
  const spy = vi.spyOn(batch, 'readBatch').mockImplementation(async (...args) => {
    const started = performance.now();
    const result = await read(...args).finally(() => timing?.('readBatch', performance.now() - started));
    // Только ключ клиента ограничен одной коллекцией tickets. Число в конце
    // смешанного запроса проверяем точно в индексе и дополняем частями в SQL.
    const first = args[2][0];
    const numericSupplement = first?.collection === 'tickets' && args[1].collections.length === 1 && first.prefix === false;
    recordBatch(first?.collection, result, numericSupplement);
    return result;
  });
  try {
    return await countQueriesDuring(fn, recordSql, timing, details ? timing : undefined);
  } finally {
    spy.mockRestore();
  }
}

function period(fromSec: number) {
  return {
    fromSec, calls: 0, grants: 0, sampledMs: 0, nodeCpuMs: 0, peakRssMiB: 0, maxTimerLagMs: 0,
    appBusy: 0, appWait: 0, authBusy: 0, authWait: 0, samples: 0, active: 0, locks: 0, io: 0, background: 0,
    times: new Map<string, number[]>(),
  };
}

/** Независимые распределения. Время удержания соединения включает транзакцию,
 * parallel включает вектор, точный поиск и слова. Наблюдение ведёт отдельный пул теста. */
export async function profileSuggestLoad(call: Parameters<typeof measureSuggestLoad>[0], rps: number, indexed: Parameters<typeof measureSuggestLoad>[2]) {
  const details = process.env.PERF_SUGGEST_DETAILS === '1';
  const durations = new Map<string, number[]>();
  const active = new Map<number, ConnectionMark>();
  const timing = (stage: string, ms: number, mark?: ConnectionMark) => {
    recordStage(stage, ms, mark);
    if (mark?.pid !== undefined) {
      if (stage === 'poolWait') active.set(mark.pid, mark);
      if (stage === 'connectionHeld') active.delete(mark.pid);
    }
    if (stage === 'connectionHeld') recordStage('grants', 1, false);
    if (!durations.has(stage)) durations.set(stage, []);
    durations.get(stage)!.push(ms);
  };
  const stages = channel('hdk.suggest.stage');
  const record = (event: unknown) => {
    const { stage, ms } = event as { stage: string; ms: number };
    timing(stage, ms);
  };
  const db = { samples: 0, peakPoolWait: 0, peakLockWait: 0, peakIoWait: 0, peakActive: 0, missed: 0 };
  const windows = new Map<number, ReturnType<typeof period>>();
  const windowAt = (elapsed: number) => {
    const second = Math.floor(elapsed / 5000) * 5;
    if (!windows.has(second)) windows.set(second, period(second));
    return windows.get(second)!;
  };
  let start = performance.now();
  let last = start;
  let cpu = process.cpuUsage();
  const gc: { fromMs: number; ms: number }[] = [];
  type Wait = Pick<ConnectionMark, 'pool' | 'connection'> & { type: 'Lock' | 'IO' };
  const observations: {
    fromMs: number; toMs: number; cpuFromMs: number; cpuToMs: number; nodeCpuMs: number; timerLagMs: number;
    busy: number; queued: number; active: number; locks: number; io: number; waits: Wait[];
  }[] = [];
  const collect = (entries: PerformanceEntry[]) => {
    for (const entry of entries) {
      if (entry.startTime >= start) gc.push({ fromMs: entry.startTime - start, ms: entry.duration });
    }
  };
  const observer = details ? new PerformanceObserver(list => collect(list.getEntries())) : undefined;
  const rank = ranking.rankHits;
  const spy = details ? vi.spyOn(ranking, 'rankHits').mockImplementation((...args) => {
    const begin = performance.now();
    try {
      return rank(...args);
    } finally {
      timing('rankHits', performance.now() - begin);
    }
  }) : undefined;
  // Этапы одного вызова относятся к окну фактического старта даже при позднем ответе.
  // Показания процессов и пулов относятся к моменту замера, включая хвост после 20 с.
  const observe = {
    start(at: number) { start = last = at; cpu = process.cpuUsage(); },
    call(elapsed: number, times: Record<string, number> = {}) {
      const w = windowAt(elapsed);
      w.calls++;
      w.grants += times.grants ?? 0;
      for (const [key, value] of Object.entries({ grants: 0, ...times })) {
        if (!w.times.has(key)) w.times.set(key, []);
        w.times.get(key)!.push(value);
      }
    },
  };
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    const now = performance.now();
    const w = windowAt(now - start);
    const used = process.cpuUsage();
    const cpuFromMs = last - start;
    const nodeCpuMs = (used.user + used.system - cpu.user - cpu.system) / 1000;
    const timerLagMs = Math.max(0, now - last - 250);
    w.nodeCpuMs += nodeCpuMs;
    w.sampledMs += now - last;
    w.maxTimerLagMs = Math.max(w.maxTimerLagMs, timerLagMs);
    w.peakRssMiB = Math.max(w.peakRssMiB, process.memoryUsage.rss() / 2 ** 20);
    cpu = used;
    last = now;
    const app = getAppPool();
    const auth = getAuthPool();
    w.appBusy = Math.max(w.appBusy, app.totalCount - app.idleCount);
    w.appWait = Math.max(w.appWait, app.waitingCount);
    w.authBusy = Math.max(w.authBusy, auth.totalCount - auth.idleCount);
    w.authWait = Math.max(w.authWait, auth.waitingCount);
    db.peakPoolWait = Math.max(db.peakPoolWait, w.appWait);
    if (pending) { db.missed++; return; }
    const busy = app.totalCount - app.idleCount;
    const queued = app.waitingCount;
    const snapshot = details ? new Map(active) : undefined;
    pending = pools.root.query(`select count(*) filter (where usename='hub_app') as active,
        count(*) filter (where usename='hub_app' and wait_event_type='Lock') as locks,
        count(*) filter (where usename='hub_app' and wait_event_type='IO') as io,
        ${details ? `array_agg(pid) filter (where usename in ('hub_app','hub_auth') and wait_event_type='Lock') as lock_pids,
                     array_agg(pid) filter (where usename in ('hub_app','hub_auth') and wait_event_type='IO') as io_pids,` : ''}
        count(*) filter (where backend_type <> 'client backend') as background
      from pg_stat_activity where datname=current_database() and state='active'`)
      .then(({ rows }) => {
        if (snapshot) {
          // Опрос показывает только факт ожидания внутри интервала. Не приписываем
          // ему длительность и исключаем соединения, которые успели сменить владельца.
          const waits: Wait[] = [];
          for (const [type, pids] of [['Lock', rows[0].lock_pids], ['IO', rows[0].io_pids]] as const) {
            for (const pid of pids ?? []) {
              const mark = snapshot.get(pid);
              if (mark && active.get(pid) === mark) waits.push({ type, pool: mark.pool, connection: mark.connection });
            }
          }
          observations.push({ fromMs: now - start, toMs: performance.now() - start, cpuFromMs, cpuToMs: now - start,
            nodeCpuMs, timerLagMs, busy, queued,
            active: Number(rows[0].active), locks: Number(rows[0].locks), io: Number(rows[0].io), waits });
        }
        w.samples++;
        w.active = Math.max(w.active, Number(rows[0].active));
        w.locks = Math.max(w.locks, Number(rows[0].locks));
        w.io = Math.max(w.io, Number(rows[0].io));
        w.background = Math.max(w.background, Number(rows[0].background));
        db.samples++;
        db.peakLockWait = Math.max(db.peakLockWait, Number(rows[0].locks));
        db.peakIoWait = Math.max(db.peakIoWait, Number(rows[0].io));
        db.peakActive = Math.max(db.peakActive, Number(rows[0].active));
      }).catch(() => { db.missed++; }).finally(() => { pending = undefined; });
  }, 250);
  stages.subscribe(record);
  try {
    observer?.observe({ entryTypes: ['gc'] });
    const result = await profileDuring(() => measureSuggestLoad(call, rps, indexed, observe), timing, details);
    clearInterval(timer);
    if (observer) collect(observer.takeRecords());
    observer?.disconnect();
    await pending;
    const periods = [...windows.values()].sort((a, b) => a.fromSec - b.fromSec).map(({ times, ...w }) => ({
      ...w, grantsPerCall: w.calls ? w.grants / w.calls : null,
      p95: Object.fromEntries([...times].map(([key, values]) => [key, quantiles(values).p95])),
    }));
    return { ...result, ...(details && { gc, observations }), db, periods, stages: Object.fromEntries([...durations].map(([stage, ms]) => [stage, quantiles(ms)])) };
  } finally {
    spy?.mockRestore();
    observer?.disconnect();
    stages.unsubscribe(record);
    clearInterval(timer);
    await pending;
  }
}

export async function profileCalls(fn: (index: number) => Promise<unknown>) {
  const stages = channel('hdi.similar.stage');
  async function sample(concurrency: number) {
    const durations = new Map<string, number[]>();
    const record = (event: unknown) => {
      const { stage, ms } = event as { stage: string; ms: number };
      if (!durations.has(stage)) durations.set(stage, []);
      durations.get(stage)!.push(ms);
    };
    stages.subscribe(record);
    try {
      const result = await measureCalls(fn, concurrency);
      if (!durations.size) return result;
      return { ...result, stages: Object.fromEntries([...durations].map(([stage, ms]) => [stage, quantiles(ms)])) };
    } finally {
      stages.unsubscribe(record);
    }
  }
  return profileDuring(async () => ({
    single: await sample(1),
    parallel: await sample(8),
  }));
}

export function logProfile(data: object) {
  const check = completedCheck(data);
  if (check) manifest?.completed.push(check);
  const row = manifest ? {
    ...data, build: manifest.identity.build, series: manifest.identity.series, run: manifest.identity.run,
    order: ++manifest.records, recordedAt: new Date().toISOString(),
  } : data;
  console.log('SRCH1', JSON.stringify(row));
}
