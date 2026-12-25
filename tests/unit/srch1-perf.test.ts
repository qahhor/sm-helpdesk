import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { getAppPool } from '@/db/client';
import { countQueriesDuring } from '../integration/helpers/bulk';
import { checkConditions, type ConditionResult } from '../perf/srch1-conditions';
import { completedCheck, observeResources, startSrch1Run } from '../perf/srch1-manifest';
import { summarize } from '../perf/srch1-metrics';
import { checkOrganizationIds, measureCalls, passes, pilotOwnNumbers, recordBatch, recordSql, recordStage, timedPalette } from '../perf/srch1-metrics';

vi.mock('../integration/helpers/db', () => ({}));
vi.mock('@/db/client', () => {
  const pool = { connect: async () => { throw new Error('timeout exceeded when trying to connect'); } };
  return { getAppPool: () => pool };
});
vi.mock('@/db/auth-client', () => ({ getAuthPool: () => ({ connect: async () => undefined }) }));

test('пересчёт отрицательных серий SRCH1 сохраняет каждую из 132 исходных строк', () => {
  const journal = readFileSync('docs/plans/SRCH1-measurements.jsonl', 'utf8').trim().split(/\r?\n/)
    .map(line => JSON.parse(line) as ConditionResult);
  const builds = { '517f9dc651e0ca7e': 40, a21c692fd47eafa8: 39, e6f1b92a6915466a: 37 };
  for (const [build, passed] of Object.entries(builds)) {
    const rows = journal.filter(row => row.build === build);
    expect(rows).toHaveLength(44);
    const failed = rows.filter(row => !row.pass).map(row => row.code + '.' + row.repeat).sort();
    const result = checkConditions(rows);
    expect(result).toEqual({ passed, missing: [], duplicates: [], failed, ok: false });
    // Сверяем именно числа. Отрицательные отметки сами по себе не доказывают нарушение порогов.
    expect(checkConditions(rows.map(row => ({ ...row, pass: true })))).toEqual(result);
    const key = rows[0].code + '.' + rows[0].repeat;
    expect(checkConditions(rows.slice(1)).missing).toEqual([key]);
    expect(checkConditions([...rows, rows[0]]).duplicates).toEqual([key]);
    const other = journal.find(row => row.build !== build && row.code === rows[0].code && row.repeat === rows[0].repeat)!;
    expect(checkConditions([other, ...rows.slice(1)])).toMatchObject({ passed: 0, ok: false });
  }
});

test('общая серия связывает замер с браузером и HTTP, отклоняет изменения исходников, генератора и BUILD_ID', { timeout: 30_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), 'srch1-'));
  try {
    const file = join(root, 'series.json');
    vi.stubEnv('SRCH1_SERIES_FILE', file);
    vi.stubEnv('SRCH1_REVISION', 'a'.repeat(40));
    vi.stubEnv('TYPESENSE_API_KEY', 'секрет');
    for (const folder of ['src', 'tests/perf', 'tests/fixtures', '.next', 'scripts', 'tests/helpers',
      'tests/stubs', 'public/widget/v1', 'tests/e2e']) mkdirSync(join(root, folder), { recursive: true });
    const save = (path: string, value: string) => writeFileSync(join(root, path), value);
    const inputs = [
      'src/example.ts', 'tests/perf/example.ts', 'tests/fixtures/srch1.ts', 'tests/fixtures/srch1-examples.ts',
      'scripts/dev-up.mjs', 'scripts/mock-oidc.mjs', 'scripts/mock-smartup-host.mjs', 'scripts/mock-telegram.mjs',
      'scripts/next.mjs', 'scripts/build-cli.mjs', 'scripts/start-standalone.mjs', 'scripts/widget-build.mjs',
      'tests/stubs/server-only.ts', 'tests/helpers/totp.ts', 'public/widget/v1/site-widget.js',
      'tests/e2e/client.setup.ts', 'tests/e2e/staff.setup.ts', 'tests/e2e/global-setup.ts',
    ];
    for (const path of inputs) save(path, '1');
    const perf = startSrch1Run('perf', root);
    expect(perf).toMatchObject({ revision: 'a'.repeat(40), buildId: null });
    expect(perf.datasetHash).toMatch(/^[0-9a-f]{64}$/);
    expect(() => startSrch1Run('http', root)).toThrow(/BUILD_ID/);
    save('.next/BUILD_ID', 'first');
    const browser = startSrch1Run('browser', root);
    expect(browser).toMatchObject({ build: perf.build, series: perf.series, buildId: 'first' });
    expect(startSrch1Run('http', root)).toMatchObject({ series: perf.series, buildId: 'first' });
    expect(JSON.stringify(browser) + readFileSync(file, 'utf8')).not.toContain('секрет');
    save('.next/BUILD_ID', 'second');
    expect(() => startSrch1Run('http', root)).toThrow(/BUILD_ID/);
    save('.next/BUILD_ID', 'first');
    for (const path of inputs) {
      save(path, '3');
      expect(() => startSrch1Run('perf', root), path).toThrow(/версии/);
      save(path, '1');
    }
    vi.stubEnv('SRCH1_REVISION', 'b'.repeat(40));
    expect(() => startSrch1Run('perf', root)).toThrow(/версии/);
    vi.stubEnv('SRCH1_REVISION', 'секрет');
    expect(() => startSrch1Run('perf', root)).toThrow(/SRCH1_REVISION/);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

test('ресурсы учитывают только свои порты, пропуск наблюдения и завершение процесса без утечки данных', () => {
  vi.useFakeTimers();
  const pg = 'a'.repeat(64), index = 'b'.repeat(64), other = 'c'.repeat(64);
  const stdout = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdout, kill: vi.fn() });
  try {
    vi.stubEnv('DATABASE_URL_APP', 'postgres://app:секрет@localhost:56001/db');
    vi.stubEnv('TYPESENSE_TEST_URL', 'http://localhost:56002');
    const ps = vi.spyOn(childProcess, 'execFileSync').mockReturnValue(
      pg + ' 0.0.0.0:56001->5432/tcp\n' + other + ' 0.0.0.0:56003->5432/tcp\n' + index + ' [::]:56002->8108/tcp');
    const spawn = vi.spyOn(childProcess, 'spawn').mockReturnValue(child as unknown as ReturnType<typeof childProcess.spawn>);
    const end = observeResources(true);
    expect(ps.mock.calls[0][1]).toContain('label=hlpdsk.group=hlpdsk_tmp_grp');
    expect(spawn.mock.calls[0][1]).toEqual(expect.arrayContaining([pg, index]));
    expect(spawn.mock.calls[0][1]).not.toContain(other);
    stdout.write('\x1b[2J\x1b[H' + pg + ' 102.51% 12.2% 10MB / 2kB\n' + index + ' 0.01% 2.03% 512B / 0B\n');
    vi.advanceTimersByTime(5000);
    stdout.write(pg + ' 0.01% 2.03% секрет\n');
    child.emit('error', new Error('секрет'));
    vi.advanceTimersByTime(5000);
    const resources = end();
    expect(resources).toMatchObject({ comparable: false, missed: { host: 0, postgres: 1, typesense: 1 } });
    expect(resources.samples[0]).toMatchObject({
      generatorCpuMs: expect.any(Number), rssMiB: expect.any(Number), hostFreeMiB: expect.any(Number),
      postgres: { cpuPct: 102.51, memoryPct: 12.2, readBytes: 10000000, writtenBytes: 2000 },
      typesense: { cpuPct: 0.01, memoryPct: 2.03, readBytes: 512 },
    });
    expect(JSON.stringify(resources)).not.toMatch(/секрет|56001|localhost|a{64}/);
    expect(child.kill).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    vi.stubEnv('TYPESENSE_TEST_URL', 'http://external.invalid:56002');
    const finish = observeResources(true);
    expect(spawn.mock.calls[1][1]).not.toContain(index);
    finish();
  } finally {
    stdout.destroy();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});

test('289 границ без накопления задержки, ранняя доставка, пропущенный интервал и остановка до таймера', { timeout: 30_000 }, () => {
  vi.useFakeTimers();
  try {
    // Проверяем границы, а не процессор: почти 300 настоящих опросов ядер на занятой машине не укладывались в срок теста.
    const [core] = os.cpus();
    vi.spyOn(os, 'cpus').mockImplementation(() => [{ ...core!, times: { ...core!.times, idle: core!.times.idle + performance.now() } }]);
    vi.spyOn(childProcess, 'execFileSync').mockReturnValue('');
    const clock = performance.now.bind(performance);
    let offset = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock() + offset);
    const finish = observeResources(false);
    offset = -0.25;
    vi.advanceTimersByTime(5000);
    offset = 0;
    vi.advanceTimersByTime(1);
    for (let i = 2; i <= 289; i++) {
      const due = 5000 * i - offset - clock();
      offset += i === 20 ? 657 : 21;
      vi.advanceTimersByTime(due);
    }
    const result = finish();
    expect(result).toMatchObject({ absolute: true, missed: { host: 0 } });
    expect(result.samples).toHaveLength(289);
    expect(result.samples[0]).toMatchObject({ boundary: 1, elapsedMs: 5001 });
    expect(result.samples[19]).toMatchObject({ boundary: 20, elapsedMs: 100657 });
    expect(result.samples[288]).toMatchObject({ boundary: 289, elapsedMs: 1445021 });
    expect(vi.getTimerCount()).toBe(0);

    const delayed = observeResources(false);
    offset += 5012;
    vi.advanceTimersByTime(5000);
    vi.advanceTimersByTime(4988);
    expect(delayed()).toMatchObject({
      comparable: false, missed: { host: 1 },
      samples: [{ boundary: 2, elapsedMs: 10012 }, { boundary: 3, elapsedMs: 15000 }],
    });
    const stopped = observeResources(false);
    offset += 5000;
    expect(stopped()).toMatchObject({ durationMs: 5000, missed: { host: 1 }, samples: [], comparable: false });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

test('состав замера хранит фактический путь каждого режима, в том числе при неудаче', () => {
  const pair = completedCheck({
    code: 'T01', repeat: 2, pass: false, single: { mode: 'typesense' }, parallel: { mode: 'mixed' }, token: 'секрет',
  });
  expect(pair).toEqual({ code: 'T01', repeat: 2, pass: false, modes: ['typesense', 'mixed'] });
  expect(completedCheck({ name: 'проба', warm: { mode: 'fallback' } })).toMatchObject({ modes: ['fallback'], warmup: true });
  expect(completedCheck({ name: 'поток', offeredRps: 50, mode: 'postgres' })).toMatchObject({ modes: ['postgres'], offeredRps: 50 });
  expect(completedCheck({ locale: 'all', repeat: 1, count: 1000, sqlOnly: 144, tsOnly: 0 })).toMatchObject({ pairs: 1000 });
  expect(completedCheck({ name: '44 условия SRCH1', passed: 37 })).toBeUndefined();
});

function successfulConditions(): ConditionResult[] {
  const rows: ConditionResult[] = [];
  for (const repeat of [1, 2]) {
    for (const code of 'P01 P02 P03 P04 P05 P06 P07 P08 P09 P10 P11 T01 T02 T03 T04 T05 F01 F02 F03 L01 L02 L03'.split(' ')) {
      const index = code.startsWith('T') || code === 'L02';
      const fallback = code.startsWith('F') || code === 'L03';
      const count = code.startsWith('L') ? 1000 : 40;
      const ms = (code === 'P05' || code === 'F01' ? 10 : 20) * repeat + (['F01', 'F02'].includes(code) ? 2 : 0);
      const summary = summarize(Array.from({ length: count }, () => ({
        ms, queries: 1, indexed: index || fallback, indexSuccesses: +index, indexFailure: fallback,
      })));
      const row = { code, repeat, build: 'версия', pass: true };
      if (count === 40) rows.push({ ...row, single: summary, parallel: { ...summary } });
      else rows.push({ ...row, load: {
        ...summary, offeredRps: 50, seconds: 20, warmup: 5, useful: count, completed: count,
        usefulInWindow: count, drainMs: 0, scheduled: summary, backlog: [0, 0, 0, 0], windowRps: [50, 50, 50],
      } });
    }
  }
  return rows;
}

test('для приёмки нужны 44 уникальных условия с индексом на одной сборке', () => {
  const rows = successfulConditions();
  expect(checkConditions(rows)).toEqual({ passed: 44, missing: [], duplicates: [], failed: [], ok: true });
  expect(checkConditions(rows.slice(1))).toMatchObject({ passed: 43, missing: ['P01.1'], ok: false });
  expect(checkConditions([...rows, rows[0]])).toMatchObject({ passed: 43, duplicates: ['P01.1'], ok: false });
  expect(checkConditions([...rows, { ...rows[0], code: 'X01' }])).toMatchObject({ failed: ['X01.1'], ok: false });
  expect(checkConditions(rows.filter(r => !r.code.startsWith('T'))).missing).toHaveLength(10);
  rows[1].build = 'другая';
  expect(checkConditions(rows).ok).toBe(false);
});

test.each([1, 8])('один вызов без SQL не скрывается за максимумом остальных 39, потоков %i', async concurrency => {
  const rows = successfulConditions();
  const row = rows[0];
  if (!('single' in row)) throw new Error('Нет P01');
  const stats = await measureCalls(async i => {
    if (i !== 17) {
      recordSql();
      recordSql();
    }
    return [1];
  }, concurrency);
  expect(stats).toMatchObject({ count: 40, minQueries: 0, queries: 2, sqlTotal: 78 });
  row[concurrency === 1 ? 'single' : 'parallel'] = stats;
  expect(passes(row.single, row.parallel, { limit: 300, alarm: 600 })).toBe(false);
  expect(checkConditions(rows)).toMatchObject({ passed: 43, failed: ['P01.1'], ok: false });
});

test('даже успешный ответ через резервный путь не скрывает тайм-аут запроса', () => {
  for (const field of ['timeouts', 'unavailable'] as const) {
    const rows = successfulConditions();
    const row = rows.find(r => r.code === 'F01')!;
    if (!('single' in row)) throw new Error('Нет F01');
    row.single[field] = 1;
    expect(checkConditions(rows)).toMatchObject({ ok: false, failed: expect.arrayContaining(['F01.1']) });
  }
});

test('одна версия не разрешает склеивать условия разных серий и запусков', () => {
  const rows = successfulConditions().map(row => ({ ...row, series: 'одна', run: 'первый' }));
  expect(checkConditions(rows).ok).toBe(true);
  for (const change of [{ series: 'другая' }, { run: 'второй' }, { run: undefined }, { series: undefined }]) {
    expect(checkConditions([{ ...rows[0], ...change }, ...rows.slice(1)])).toMatchObject({ passed: 0, ok: false });
  }
  expect(checkConditions(rows.map(row => ({ ...row, run: '' })))).toMatchObject({ passed: 0, ok: false });
  expect(checkConditions(rows.map(row => ({ ...row, series: undefined })))).toMatchObject({ passed: 0, ok: false });
});

test('порог отката равен p95 своего запроса SQL и повтора плюс 2 мс без округления', () => {
  const rows = successfulConditions();
  for (const row of rows) {
    if ('single' in row && row.repeat === 1 && ['F01', 'F02'].includes(row.code)) row.single.p95 += 0.0001;
  }
  expect(checkConditions(rows.reverse())).toMatchObject({ passed: 42, failed: ['F01.1', 'F02.1'], ok: false });
});

test.each(['windowRps', 'backlog'] as const)('незаполненные позиции %s лишают поток зачёта', field => {
  const rows = successfulConditions();
  for (const row of rows) {
    if (row.code === 'L01' && row.repeat === 1 && 'load' in row) {
      row.load[field] = new Array<number>(field === 'windowRps' ? 3 : 4);
    }
  }
  expect(checkConditions(rows)).toMatchObject({ passed: 43, failed: ['L01.1'], ok: false });
});

test('поток с null в scheduled.p95 из журнала не засчитывается даже при pass=true', () => {
  const rows = successfulConditions();
  for (const row of rows) {
    if (row.code === 'L01' && row.repeat === 1 && 'load' in row) row.load.scheduled.p95 = Number.NaN;
  }
  const logged = JSON.parse(JSON.stringify(rows));
  expect(checkConditions(logged)).toMatchObject({ passed: 43, failed: ['L01.1'], ok: false });
});

test('отметка успеха не заменяет попытки, путь, пороги и окна', () => {
  const rows = successfulConditions();
  for (const row of rows) {
    if (row.repeat !== 1) continue;
    if ('single' in row) {
      if (row.code === 'P01') row.parallel.count--;
      if (row.code === 'P03') row.single.queries = 0;
      if (row.code === 'P04') row.parallel.p95 = 200.001;
      if (row.code === 'T01') row.single.indexed = 0;
      if (row.code === 'T02') row.pass = false;
    } else {
      if (row.code === 'L01') row.load.count--;
      if (row.code === 'L02') row.load.windowRps[1] = 49.8;
      if (row.code === 'L03') row.load.scheduled.p95 = 500.001;
    }
  }
  expect(checkConditions(rows)).toMatchObject({ passed: 36, ok: false,
    failed: ['P01.1', 'P03.1', 'P04.1', 'T01.1', 'T02.1', 'L01.1', 'L02.1', 'L03.1'] });
});

test('из миллиона обращений у клиента по одному из каждой тысячи, все статусы и обе видимости', () => {
  const own = pilotOwnNumbers(1_000_000);
  expect(own).toHaveLength(1000);
  expect(own.every((n, i) => n > 1000 * i && n <= 1000 * (i + 1))).toBe(true);
  expect(own).toContain(42);
  expect(own.filter(n => n % 10 === 0)).toHaveLength(100);
  for (const remainder of [0, 1, 2, 3, 4]) expect(own.filter(n => n % 100 === remainder)).toHaveLength(10);
});

test('замер сохраняет хвост p99 и не относит отказ или лимит к полезным пустым результатам', async () => {
  vi.useFakeTimers();
  try {
    const summary = await measureCalls(async i => {
      vi.advanceTimersByTime(i + 1);
      if (i === 0) throw new Error('данные не для журнала');
      if (i === 1) return { items: [], limited: true };
      return { items: i < 12 ? [] : ['данные не для журнала'] };
    }, 1, 100);
    expect(summary).toMatchObject({ count: 100, p50: 50, p95: 95, p99: 99, errors: 1, limited: 1, empty: 10, emptyPct: 10 });
    expect(JSON.stringify(summary)).not.toContain('данные не для журнала');
  } finally {
    vi.useRealTimers();
  }
});

test('параллельные SQL и повторы обращения к индексу не смешивают счётчики запросов', async () => {
  let active = 0;
  let peak = 0;
  const summary = await measureCalls(async i => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    recordSql();
    if (i % 2 === 0) {
      recordSql();
      recordBatch('orgs', { kind: 'fallback', reason: 'timeout' });
      recordBatch('orgs', { kind: 'fallback', reason: 'breaker_open' });
    } else if (i === 1) {
      recordBatch('orgs', { kind: 'ids', results: [{ hits: [], found: 0 }] });
    }
    active--;
    return { rows: [1] };
  }, 8, 40);
  expect(peak).toBe(8);
  expect(summary).toMatchObject({ count: 40, queries: 2, sqlTotal: 60, timeouts: 20, fallback: 21, fallbackPct: 52.5 });
});

test('дополнение пустого имени в SQL не смешивается с отказами индекса', async () => {
  const summary = await measureCalls(async () => {
    recordBatch('people', { kind: 'ids', results: [{ hits: [], found: 0 }] });
    recordSql();
    return { items: [1] };
  }, 1, 1);
  expect(summary).toMatchObject({ indexed: 1, fallback: 1, sqlSupplementPct: 100, indexFailures: 0, empty: 0 });
  expect(passes(summary, summary, { limit: 500, indexed: true })).toBe(true);
});

test('дополнение числового запроса в SQL учитывается при полном ответе индекса без сбоя', async () => {
  const summary = await measureCalls(async i => {
    const exact = { hits: [{ id: '1', tokensMatched: 2, textMatch: 100 }], found: 1 };
    recordBatch('tickets', { kind: 'ids', results: [exact] }, i === 1);
    return { items: [1] };
  }, 1, 2);
  expect(summary).toMatchObject({ indexed: 2, indexSuccesses: 2, fallback: 1, sqlSupplement: 1, indexFailures: 0 });
});

test('для похожих идей SQL дополняет полностью пустой ответ индекса', async () => {
  const summary = await measureCalls(async i => {
    const empty = { hits: [], found: 0 };
    const top = { hits: [{ id: '1_ru', tokensMatched: 3, textMatch: 100 }], found: 25 };
    recordBatch(i === 2 ? 'solutions' : 'ideas', { kind: 'ids', results: [empty, i === 1 ? top : empty] });
    return { items: [1] };
  }, 1, 3);
  expect(summary).toMatchObject({ indexed: 3, indexSuccesses: 3, fallback: 1, sqlSupplement: 1, indexFailures: 0 });
});

test('пилот проверяет обе нагрузки, порог SQL и доступность результата, даже при низком p95', async () => {
  const ok = summarize([{ ms: 1, queries: 1, indexSuccesses: 0 }]);
  const limits = { limit: 50, alarm: 200 };
  expect(passes({ ...ok, minQueries: 25, queries: 25, sqlTotal: 25, p95: 50 }, { ...ok, p95: 200 }, limits)).toBe(true);
  expect(passes(ok, { ...ok, p95: 201 }, limits)).toBe(false);
  expect(passes({ ...ok, queries: 26 }, ok, limits)).toBe(false);
  expect(passes(ok, { ...ok, limited: 1 }, limits)).toBe(false);
  expect(passes({ ...ok, errors: 1 }, ok, limits)).toBe(false);
  expect(passes(ok, ok, { ...limits, indexed: true })).toBe(false);
});

test('постоянный откат не засчитывается как измерение рабочего индекса, а подмена отката индексом тоже видна', async () => {
  const sample = await measureCalls(async () => {
    recordBatch('ideas', { kind: 'fallback', reason: 'breaker_open' });
    recordSql();
    return [1];
  }, 1, 1);
  expect(passes(sample, sample, { limit: 500, indexed: true })).toBe(false);
  expect(passes(sample, sample, { limit: 500, indexed: 'fallback' })).toBe(true);
  expect(passes({ ...sample, indexFailures: 0 }, sample, { limit: 500, indexed: 'fallback' })).toBe(false);
});

test('39 отказов из 40 не подтверждают скорость Typesense, успешный вызов измеряется отдельно', async () => {
  const sample = await measureCalls(async i => {
    recordBatch('ideas', i === 0 ? { kind: 'ids', results: [] } : { kind: 'fallback', reason: 'breaker_open' });
    return [1];
  }, 1);
  expect(passes(sample, sample, { limit: 500, indexed: true })).toBe(false);
  expect(passes(sample, sample, { limit: 500, indexed: 'fallback' })).toBe(false);
  expect(sample).toMatchObject({ mode: 'mixed', indexSuccesses: 1, indexFailures: 39, indexFailurePct: 97.5,
    indexOnly: { count: 1 }, fallbackOnly: { count: 39 } });
});

test('палитра с успешным поиском, добором из SQL и отказом в одной попытке выделяется отдельно', async () => {
  const sample = await measureCalls(async () => {
    recordBatch('tickets', { kind: 'ids', results: [] });
    recordBatch('people', { kind: 'ids', results: [{ hits: [], found: 0 }] });
    recordBatch('orgs', { kind: 'fallback', reason: 'timeout' });
    return [1];
  }, 1, 1);
  expect(passes(sample, sample, { limit: 500, indexed: 'fallback' })).toBe(false);
  expect(passes(sample, sample, { limit: 500, indexed: true })).toBe(false);
  expect(sample).toMatchObject({ mode: 'mixed', indexSuccesses: 2, indexFailures: 1, indexFailurePct: 100,
    sqlSupplementPct: 100, indexOnly: null, mixedCalls: { count: 1 }, fallbackOnly: null });
});

test('повторный замер возвращает те же методы пула и повторно выданного соединения', async () => {
  const client = {
    released: 0,
    async query(sql: string) { return [this.released, sql]; },
    release() { this.released++; },
  };
  const { query, release } = client;
  const pool = getAppPool() as unknown as { connect: () => Promise<typeof client> };
  const initial = pool.connect;
  const connect = async function (this: typeof pool) {
    expect(this).toBe(pool);
    return client;
  };
  pool.connect = connect;
  let counted = 0;
  try {
    for (let round = 0; round < 2; round++) {
      await countQueriesDuring(async () => {
        for (let i = 0; i < 3; i++) {
          const connection = await pool.connect();
          expect(await connection.query('select 1')).toEqual([round * 3 + i, 'select 1']);
          connection.release();
          expect(connection.query).toBe(query);
          expect(connection.release).toBe(release);
        }
      }, () => { counted++; });
      expect(pool.connect).toBe(connect);
    }
    expect(counted).toBe(6);
  } finally {
    pool.connect = initial;
  }
});

test('тайм-аут пула виден, даже если вызывающий обработал ошибку и вернул результат', async () => {
  const waits: number[] = [];
  const sample = await countQueriesDuring(() => measureCalls(async () => {
    await getAppPool().connect().catch(() => undefined);
    return [1];
  }, 1, 1), recordSql, (stage, ms) => { if (stage === 'poolWait') waits.push(ms); });
  expect(sample).toMatchObject({ timeouts: 1, poolTimeouts: 1, errors: 0, queries: 0, empty: 0 });
  expect(waits).toHaveLength(1);
  expect(waits[0]).toBeGreaterThanOrEqual(0);
});

test('подбор и палитра сохраняют отдельные эталоны для каждого запроса с учётом порядка и числа ID', () => {
  const picks = checkOrganizationIds();
  const palette = checkOrganizationIds();
  picks('a', ['1', '2', '3']);
  picks('b', ['2', '4']);
  palette('a', ['2', '1']);
  picks('a', ['1', '2', '3']);
  palette('a', ['2', '1']);
  expect(() => picks('a', ['1', '2'])).toThrow();
  expect(() => picks('b', ['2', '3'])).toThrow();
  expect(() => palette('a', ['1', '2'])).toThrow();
  expect(() => palette('a', ['2'])).toThrow();
  expect(() => palette('a', ['2', '1', '3'])).toThrow();
  expect(() => palette('b', [])).toThrow();
});

test('палитра учитывает первую непустую доступную группу отдельно от полного ответа', async () => {
  vi.useFakeTimers();
  try {
    const delay = (ms: number) => async () => {
      await new Promise(resolve => setTimeout(resolve, ms));
      if (ms === 510) {
        recordSql();
        recordStage('searchIds', 120);
        recordBatch('ideas', { kind: 'fallback', reason: 'timeout' });
      }
      return { items: [{ label: 'Карточка', rank: 1, href: '/ticket' }] };
    };
    const result = measureCalls(async () => timedPalette(() => [
      { kind: 'tickets', load: async () => ({ items: [] }) },
      { kind: 'people', load: delay(20) },
      { kind: 'contacts', load: delay(80) },
      { kind: 'ideas', load: delay(510) },
      { kind: 'problems', load: async () => { throw new Error('источник недоступен'); } },
    ]), 1, 1);
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({ first: { count: 1, p95: 20 }, p95: 500, timeouts: 1, unavailable: 1, empty: 0, sqlTotal: 1 });
    expect(await result).toMatchObject({ palette: {
      people: { load: { p95: 20 }, sqlTotal: 0, unavailable: 0 },
      ideas: { load: { p95: 510 }, sqlTotal: 1, unavailable: 1, errors: 0, searchIds: { p95: 120 }, failures: { 'ideas.timeout': 1 } },
      problems: { wait: { p95: 20 }, unavailable: 1, errors: 1 },
    } });
    expect(await result).toMatchObject({ paletteIncidents: [{ returnedMs: 500, groups: [
      { kind: 'ideas', reason: 'source500', failures: ['ideas.timeout'] },
      { kind: 'problems', reason: 'error', failures: [] },
    ] }] });
  } finally {
    vi.useRealTimers();
  }
});

test('ошибка на 600 мс до ответа палитры не отменяет тайм-аут источника на 500 мс', async () => {
  vi.useFakeTimers();
  try {
    const load = async () => {
      await new Promise(resolve => setTimeout(resolve, 400));
      return { items: [] };
    };
    const result = measureCalls(async () => timedPalette(() => [
      { kind: 'ideas', load: async () => {
        await new Promise(resolve => setTimeout(resolve, 600));
        throw new Error('поздняя ошибка');
      } },
      { kind: 'tickets', load },
      { kind: 'people', load },
      { kind: 'tasks', load },
    ]), 1, 1);
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({
      p95: 800, timeouts: 1, unavailable: 1,
      palette: { ideas: { timeouts: 1, unavailable: 1 } },
      paletteIncidents: [{ returnedMs: 800, groups: [
        { kind: 'ideas', reason: 'source500', load: 600, error: true },
      ] }],
    });
  } finally {
    vi.useRealTimers();
  }
});

test('отказ индекса и общий срок палитры остаются в одном вызове даже при поздней ошибке источника', async () => {
  vi.useFakeTimers();
  try {
    const load = async () => {
      await new Promise(resolve => setTimeout(resolve, 480));
      return { items: [] };
    };
    const result = measureCalls(async () => timedPalette(() => [
      { kind: 'tickets', load: async () => {
        recordBatch('tickets', { kind: 'fallback', reason: 'timeout' });
        return load();
      } },
      { kind: 'people', load },
      { kind: 'contacts', load: async () => {
        await new Promise(resolve => setTimeout(resolve, 510));
        throw new Error('ошибка после срока группы');
      } },
      { kind: 'ideas', load: async () => { await load(); throw new Error('ошибка после возврата'); } },
      { kind: 'tasks', load: async () => { await load(); throw new Error('ошибка после возврата'); } },
    ]), 1, 1);
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({ p95: 950, paletteIncidents: [{ returnedMs: 950, groups: [
      { kind: 'tickets', failures: ['tickets.timeout'] },
      { kind: 'contacts', reason: 'source500', wait: 0, load: 510, error: true },
      { kind: 'ideas', reason: 'total950', wait: 480, load: 480, error: true },
      { kind: 'tasks', reason: 'total950', wait: 480, load: 480, error: true },
    ] }] });
  } finally {
    vi.useRealTimers();
  }
});
