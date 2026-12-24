import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { recount, recountProfiles } from '../../scripts/load/srch1-recount.mjs';
import { windowBoundary } from '../../scripts/load/srch1-window.mjs';
import { checkConditions, type ConditionResult } from '../perf/srch1-conditions';
import { completedCheck } from '../perf/srch1-manifest';

function historical(build: string, file = 'SRCH1-measurements') {
  return readFileSync('docs/plans/' + file + '.jsonl', 'utf8').trim().split(/\r?\n/)
    .map(line => JSON.parse(line) as ConditionResult).filter(row => row.build === build);
}

test('CLI сохраняет оба отрицательных результата и возвращает 1 из-за нарушений порогов', () => {
  const result = spawnSync(process.execPath, [
    'scripts/load/srch1-recount.mjs', '--journal', 'docs/plans/SRCH1-closure-measurements.jsonl',
  ], { encoding: 'utf8', windowsHide: true });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe('');
  expect(result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line))).toMatchObject([
    { passed: 39, windows: 14, ok: false }, { passed: 38, windows: 13, ok: false },
  ]);
});

test.each([
  ['cad72960744e28c2', 39, 14, 'SRCH1-closure-measurements'],
  ['f60fd1935657536c', 38, 13, 'SRCH1-closure-measurements'],
  ['eee7352629df9f15', 42, 14, 'SRCH1-next-measurements'],
  ['565545d54f1e3428', 42, 17, 'SRCH1-next-measurements'],
] as const)('44 условия и 18 окон версии %s', (build, passed, windows, file) => {
  const rows = historical(build, file);
  expect(rows).toHaveLength(44);
  const expected = checkConditions(rows);
  expect(expected).toMatchObject({ passed, ok: false, missing: [], duplicates: [] });
  expect(recount(rows)).toMatchObject({ ...expected, windows });
  expect(recount(rows.map(row => ({ ...row, pass: true })))).toMatchObject({ ...expected, windows });
  expect(recount([...rows, rows[0]]).duplicates).toEqual([rows[0].code + '.' + rows[0].repeat]);
  expect(recount([{ ...rows[0], build: 'другой' }, ...rows.slice(1)])).toMatchObject({ passed: 0, ok: false });
});

test('ровно на отсечке ответ остаётся в очереди, ранний старт, ошибка и диагностика исключают зачёт', () => {
  const { rows } = recountProfiles(profiles());
  const row = rows.find((r: ConditionResult) => r.code === 'L01' && r.repeat === 1);
  const samples = Array.from({ length: 1000 }, (_, i) => ({
    i, due: 20 * i, started: 20 * i, finished: 20 * i + (i === 499 ? 20 : 1),
  }));
  const boundaries = [5, 10, 15, 20].map((second, i) =>
    windowBoundary(samples, 0, second, second * 50, [250, 499, 750, 1000][i]));
  expect(boundaries[1]).toMatchObject({ completed: 499, pending: 1, oldest: { afterMs: 0 } });
  const original = row.load;
  row.load = { ...original, boundaries, backlog: [0, 1, 0, 0], windowRps: [49.8, 50.2, 50] };
  expect(recount(rows)).toMatchObject({ passed: 43, failed: ['L01.1'], windows: 17 });
  for (const change of [
    { boundaries: original.boundaries.map((b: object, i: number) => ({ ...b, earlyStarts: +(i === 0) })) },
    { errors: 1 }, { shift: 0 }, { shift: 7 },
  ]) {
    row.load = { ...original, ...change };
    expect(recount(rows)).toMatchObject({ passed: 43, failed: ['L01.1'], ok: false });
  }
});

test('независимые числа совпадают с проверкой генератора даже при подмене отметок успеха', () => {
  for (const [build, passed] of Object.entries({ '517f9dc651e0ca7e': 40, a21c692fd47eafa8: 39, e6f1b92a6915466a: 37 })) {
    const rows = historical(build);
    const expected = checkConditions(rows);
    expect(expected.passed).toBe(passed);
    expect(recount(rows)).toMatchObject(expected);
    expect(recount(rows.reverse().map(row => ({ ...row, pass: true })))).toMatchObject(expected);
  }
});

test('пропуск, повтор, смена серии или запуска исключают зачёт', () => {
  const rows = historical('e6f1b92a6915466a').map(row => ({ ...row, series: 'одна', run: 'первый' }));
  const key = rows[0].code + '.' + rows[0].repeat;
  expect(recount(rows.slice(1)).missing).toEqual([key]);
  expect(recount([...rows, rows[0]]).duplicates).toEqual([key]);
  for (const change of [{ series: 'другая' }, { run: 'второй' }, { build: 'другой' }]) {
    expect(recount([{ ...rows[0], ...change }, ...rows.slice(1)])).toMatchObject({ passed: 0, ok: false });
  }
});

test('перечисляет все нарушения с фактическими значениями и порогами', () => {
  const rows = historical('e6f1b92a6915466a');
  for (const row of rows) {
    if (row.repeat !== 1) continue;
    if ('load' in row) row.load.windowRps = [50, 50, 50];
    else if (row.code === 'P05') row.single.p95 = 1;
    else if (row.code === 'F01') row.single.p95 = 4;
    else if (row.code === 'T01') Object.assign(row.parallel, { queries: 26, indexSuccesses: 0, p95: 201 });
  }
  const result = recount(rows);
  expect(result.failed).toEqual(expect.arrayContaining(['T01.1', 'F01.1']));
  for (const reason of ['F01.1 single.p95=4', '<= 3', 'parallel.queries=26', 'parallel.indexSuccesses=0',
    'parallel.p95=201', 'windowRps']) expect(result.errors.join('\n')).toContain(reason);
});

test('окна Typesense #2 при 50/с учитывают только полезные завершения по обеим границам', () => {
  const rows = historical('e6f1b92a6915466a');
  const row = rows.find(r => r.code === 'L02' && r.repeat === 2)!;
  if (!('load' in row)) throw new Error('Нет потока L02.2');
  const backlog = [64, 309, 475, 647];
  const boundaries = [186, 191, 196, 236].map((useful, i) => {
    const planned = (i + 1) * 250;
    return { second: (i + 1) * 5, planned, completed: planned - backlog[i], useful, pending: backlog[i], skipped: 0, earlyStarts: 0 };
  });
  Object.assign(row.load, { backlog, boundaries, useful: 883, completed: 353, usefulInWindow: 236, windowRps: [1, 1, 8] });
  const { errors } = recount(rows);
  expect(errors.filter((reason: string) => reason.startsWith('L02.2 windowRps'))).toEqual([
    'L02.2 windowRps[0]=1, требуется >= 50',
    'L02.2 windowRps[1]=1, требуется >= 50',
    'L02.2 windowRps[2]=8, требуется >= 50',
  ]);
});

test('незавершённый журнал и смена исходников отклоняются до экспорта', () => {
  const meta = { build: 'версия', series: 'серия', run: 'прогон', kind: 'perf', dataset: { test: 'pilot-p95.test.ts' } };
  const start = 'SRCH1 ' + JSON.stringify(meta);
  const end = 'SRCH1_MANIFEST ' + JSON.stringify({ ...meta, settings: meta, unchanged: false });
  expect(() => recountProfiles([start])).toThrow(/MANIFEST/);
  expect(() => recountProfiles([start + '\n' + end])).toThrow(/исходник/i);
});

function profiles(current = false) {
  const sourceHash = 'a'.repeat(64), generatorHash = 'b'.repeat(64);
  const datasetHash = current ? 'e'.repeat(64) : undefined;
  const build = createHash('sha256').update(sourceHash + generatorHash + (datasetHash ?? '')).digest('hex').slice(0, 16);
  const log = (name: string, hour: number, tickets: number, rows: object[]) => {
    const key = { build, series: 'серия', run: name };
    const start = { ...key, sourceHash, generatorHash, datasetHash, revision: 'c'.repeat(40), kind: 'perf', buildId: null, node: process.version,
      at: new Date(hour * 3600000).toISOString() };
    const dataset = name === 'srch1-picks' ? { organizations: 1000, collisions: 250 }
      : { tickets, solutions: 1000, embeddings: 'stub', ...(name === 'pilot-p95' && { ideas: 10_000, votes: 500_000 }) };
    const pilot = name === 'pilot-p95', suggest = name === 'suggest-p95';
    const settings = { dataset: { test: name + '.test.ts', ...dataset }, extended: suggest ? 'off' : 'on', repeats: 2, cores: 8,
      cpu: 'cpu', hostMemoryMiB: 16384, pgImage: 'pgvector:pg18', tmpfs: false,
      settings: { jit: 'off', shared_buffers: '1GB', max_connections: '100', work_mem: '16MB', maintenance_work_mem: '256MB',
        effective_cache_size: '3GB', random_page_cost: '1.1', effective_io_concurrency: '200', max_parallel_workers_per_gather: '2' },
      postgres: '18.7', vector: '1.0.0', trgm: '1.6', migrations: { hash: 'f'.repeat(64) }, next: '16.4.6', vitest: '5.1.2',
      app: { max: 10, connectMs: 5000, queryMs: 35000 }, auth: { max: 4, connectMs: 5000, queryMs: 35000 },
      keyboard: true, soundex: true, pickers: true, palette: true, disabledGroups: [],
      withIndex: true, requireIndex: true, searchOnly: pilot, suggestPairs: pilot, suggestFallback: true,
      hybridOnly: false, skipThroughput: false, suggestShift: 0, suggestDetails: false, clock: current ? 'worker' : 'timer' };
    const documents = suggest ? { hub_solutions_v2: 3000 } : { hub_orgs_v2: 1002,
      ...(pilot && { hub_solutions_v2: 3000, hub_ideas_v2: 21300, hub_tickets_v2: 1000005 }) };
    let elapsed = 0;
    const recordedAt = rows.map(row => {
      elapsed += 'offeredRps' in row ? 20000 : 100;
      return new Date(hour * 3600000 + elapsed).toISOString();
    });
    const durationMs = rows.filter(r => 'offeredRps' in r).length * 20000 + 10010;
    const intervals = Array.from({ length: Math.floor(durationMs / 5000) }, (_, i) => (i + 1) * 5000 + (i ? 2 : 0));
    const container = { cpuPct: 0, memoryPct: 1, readBytes: 1, writtenBytes: 2 };
    const resources = { started: start.at, comparable: true, missed: { host: 0, postgres: 0, typesense: 0 },
      intervalMs: 5000, durationMs, samples: intervals.map(elapsedMs => ({
        elapsedMs, hostCpuPct: 10, hostFreeMiB: 1024, generatorCpuMs: 100, rssMiB: 128,
        postgres: container, typesense: container,
      })) };
    const end = { ...start, settings, ended: new Date(hour * 3600000 + durationMs + 490).toISOString(), unchanged: true,
      ...(current && { resources, records: rows.length }),
      index: { version: '30.2', documents }, completed: rows.map(completedCheck).filter(Boolean) };
    return ['SRCH1 ' + JSON.stringify({ ...start, ...settings }),
      ...rows.map((r, i) => 'SRCH1 ' + JSON.stringify({ ...r, ...key, ...(current && {
        order: i + 1, recordedAt: recordedAt[i],
      }) })), 'SRCH1_MANIFEST ' + JSON.stringify(end)].join('\n');
  };
  const pg: object[] = [], indexed: object[] = [], pairs: object[] = [];
  const steps: object[][] = [[], [], []], picks: object[][] = [[], []];
  for (const repeat of [1, 2]) {
    for (const [mode, provider, prefix, number, stream] of [
      ['postgres', 'PostgreSQL', 'P', 11, 'L01'], ['typesense', 'Typesense', 'T', 5, 'L02'],
      ['fallback', 'Диагностика отката', 'F', 3, 'L03'],
    ] as const) {
      const summary = (count: number) => ({ count, mode, p95: 20, queries: 2, ...(current && { minQueries: 1, sqlTotal: count + 1 }), timeouts: 0, errors: 0, limited: 0,
        unavailable: 0, poolTimeouts: 0, empty: 0, indexed: mode === 'postgres' ? 0 : count,
        indexSuccesses: mode === 'typesense' ? count : 0, indexOnly: mode === 'typesense' ? { count } : null,
        indexFailures: mode === 'fallback' ? count : 0 });
      const name = provider + ' #' + repeat;
      const pilot = mode === 'postgres' ? pg : indexed;
      const group = 'PTF'.indexOf(prefix);
      for (let i = 1; i <= number; i++) pilot.push({ name, code: prefix + String(i).padStart(2, '0'), repeat,
        single: summary(40), parallel: summary(40), pass: true });
      if (mode !== 'fallback') for (const name of ['подбор', 'палитра']) {
        picks[group].push({ name, provider, repeat, single: { ...summary(40), first: { count: 40, p95: 400 } }, parallel: summary(40) });
      }
      const attempts = Array.from({ length: 16 }, (_, i) => ({
        reason: i < 5 ? 'unreachable' : 'breaker_open', state: { open: i >= 4 },
      }));
      steps[group].push({ name, warm: { ...summary(16), diagnostic: { pass: true, attempts } } });
      for (const offeredRps of [10, 25, 50]) {
        const count = offeredRps * 20;
        const row = { name, ...summary(count), offeredRps, seconds: 20, warmup: 5, useful: count, completed: count,
          usefulInWindow: count, drainMs: 0, tail: 0, scheduled: { count, p95: 20 }, backlog: [0, 0, 0, 0],
          boundaries: [5, 10, 15, 20].map(second => ({ second, planned: second * offeredRps, completed: second * offeredRps,
            useful: second * offeredRps, pending: 0, skipped: 0, earlyStarts: 0, started: second * offeredRps,
            notStarted: 0, oldest: null })),
          windowRps: [offeredRps, offeredRps, offeredRps], pass: true };
        steps[group].push(row);
        if (offeredRps === 50) pilot.push({ ...row, code: stream, repeat });
      }
    }
    const base = { repeat, snapshot: 'd'.repeat(16), partsVerified: true };
    const file = 'pairs-' + build + '-' + base.snapshot + '-' + repeat + '.jsonl.gz';
    pairs.push({ ...base, file, sha256: String(repeat).repeat(64), indexed: 1000, texts: 104, combinations: 208, differentTexts: 0,
      differentCombinations: 0, unstableTop: repeat === 1 ? null : [] });
    for (const k of ['ru', 'uz', 'all', 1, 2, 3, 4, 5, 6, 7, 8]) {
      const count = { all: 1000, ru: 666, uz: 334 }[k] ?? 125;
      pairs.push({ ...base, [typeof k === 'number' ? 'group' : 'locale']: k, count, sameTop: count,
        sqlOnly: 0, tsOnly: 0, sqlEmpty: 0, tsEmpty: 0, missingParts: 0, dropped: 0 });
    }
  }
  const result = { name: '44 условия SRCH1', passed: 44, missing: [], duplicates: [], failed: [], ok: true };
  return [log('pilot-p95', 3, 1_000_000, [...pg, ...indexed, ...pairs, result]), log('suggest-p95', 1, 200_000, steps.flat()),
    log('srch1-picks', 2, 0, [{ total: 1000, collisions: 250 }, ...picks.flat()])];
}

test('абсолютные наблюдения допускают возврат к плану после задержки, но не подмену границы', () => {
  const logs = profiles(true).map(log => {
    let boundary = 0;
    return log.replace('"intervalMs":5000', '"absolute":true,"intervalMs":5000')
      .replaceAll('"elapsedMs":', () => '"boundary":' + ++boundary + ',"elapsedMs":')
      .replace('"elapsedMs":5000', '"elapsedMs":5657');
  });
  expect(recountProfiles(logs).report.comparable).toBe(true);
  for (const [before, after] of [
    ['"boundary":2,', '"boundary":1,'], ['"boundary":2,', ''], ['"absolute":true,', ''],
    ['"elapsedMs":5657', '"elapsedMs":4999'], ['"elapsedMs":5657', '"elapsedMs":6001'],
    ['"elapsedMs":130002', '"elapsedMs":130011'], ['"host":0', '"host":1'],
  ]) {
    const result = recountProfiles([logs[0].replace(before, after), ...logs.slice(1)]);
    expect(result.report.comparable, before + ' -> ' + after).toBe(false);
  }
});

test('хеш набора и порядок обязательны, несопоставимость ресурсов не скрывает попытки и результат', () => {
  const logs = profiles(true);
  const changed = (pattern: string, value: string) => [logs[0].replaceAll(pattern, value), ...logs.slice(1)];
  expect(recountProfiles(logs).report).toMatchObject({ comparable: true, incomparable: [], ok: true });
  expect(() => recountProfiles(changed('e'.repeat(64), 'd'.repeat(64)))).toThrow();
  expect(() => recountProfiles(changed('"order":2,', '"order":1,'))).toThrow();
  expect(() => recountProfiles(changed('"recordedAt":"1970-01-01T03', '"recordedAt":"1970-01-01T04'))).toThrow();
  for (const [before, after] of [
    ['"cores":8', '"cores":4'], ['"host":0', '"host":1'], ['"postgres":{', '"lost":{'],
    ['"intervalMs":5000', '"intervalMs":4000'], ['"durationMs":130010', '"durationMs":7000'],
    ['"elapsedMs":10002', '"elapsedMs":5000'], ['"elapsedMs":5000', '"elapsedMs":10003'],
    ['"elapsedMs":10002', '"elapsedMs":10011'], ['"durationMs":130010', '"durationMs":131000'],
    ['"readBytes":1', '"readBytes":null'], ['"writtenBytes":2', '"writtenBytes":-1'],
  ]) {
    const { rows, report } = recountProfiles(changed(before, after));
    expect(rows).toHaveLength(44);
    expect(report).toMatchObject({ comparable: false, ok: true, passed: 44 });
  }
  for (const field of ['readBytes', 'writtenBytes']) {
    const increased = logs[0].replace('"' + field + '":', '"' + field + '":9');
    expect(recountProfiles([increased, ...logs.slice(1)]).report.comparable).toBe(false);
  }
  const shorter = logs[0].replace(/,\{"elapsedMs":10002,[^\]]+\]/, ']');
  expect(recountProfiles([shorter, ...logs.slice(1)]).report.comparable).toBe(false);
});

test('новая серия требует минимум SQL каждой пары, даже если максимум и pass корректны', () => {
  const logs = profiles(true).map(log => {
    let boundary = 0;
    return log.replace('"intervalMs":5000', '"absolute":true,"intervalMs":5000')
      .replaceAll('"elapsedMs":', () => '"boundary":' + ++boundary + ',"elapsedMs":');
  });
  expect(recountProfiles(logs).report.ok).toBe(true);
  for (const total of [40, 41.5, 80]) {
    const { rows, report } = recountProfiles(logs.with(0, logs[0].replace('"sqlTotal":41,', '"sqlTotal":' + total + ',')));
    expect(report).toMatchObject({ passed: 43, failed: ['P01.1'], ok: false });
    expect(checkConditions(rows)).toMatchObject({ passed: 43, failed: ['P01.1'], ok: false });
  }
  for (const field of ['"minQueries":0,', '"minQueries":3,', '"minQueries":null,', '"minQueries":1.5,', '']) {
    const { rows, report } = recountProfiles(logs.with(0, logs[0].replace('"minQueries":1,', field)));
    expect(report).toMatchObject({ passed: 43, failed: ['P01.1'], ok: false });
    expect(checkConditions(rows)).toMatchObject({ passed: 43, failed: ['P01.1'], ok: false });
  }
  const stripped = logs.map(log => log.replaceAll('"minQueries":1,', ''));
  const { rows, report } = recountProfiles(stripped);
  for (const result of [report, recount(rows), checkConditions(rows)]) {
    expect(result).toMatchObject({ passed: 6, ok: false });
  }
});

test('три непрерывных профиля одной версии дают отдельные итоги и 44 строки для журнала', () => {
  const logs = profiles();
  const { rows, report } = recountProfiles(logs);
  expect(report).toMatchObject({ ok: true, passed: 44, windows: 18, errors: [], steps: 12, warmups: 6, fallback: 6, picks: 4 });
  expect(report.pairs).toHaveLength(2);
  expect(checkConditions(rows)).toMatchObject({ ok: true, passed: 44 });
  const changed = (pattern: string, value: string) => [logs[0].replaceAll(pattern, value), ...logs.slice(1)];
  for (const [before, after] of [['"timer"', '"worker"'], ['"suggestShift":0', '"suggestShift":1'],
    ['"suggestDetails":false', '"suggestDetails":true'], ['03:00:00', '01:00:00'], ['03:00:00', '00:00:00'],
    ['"version":"30.2"', '"version":"30.3"'], ['"generatorHash":"' + 'b'.repeat(64), '"generatorHash":"' + 'd'.repeat(64)]]) {
    expect(() => recountProfiles(changed(before, after))).toThrow();
  }
  expect(recountProfiles(changed('"unstableTop":[]', '"unstableTop":[1]')).report.ok).toBe(false);
  expect(recountProfiles(changed('"tsOnly":0', '"tsOnly":1')).report.ok).toBe(false);
  expect(recountProfiles(changed('"passed":44', '"passed":43')).report.ok).toBe(false);
});

// В браузерном журнале есть все комбинации проектов и тестов. Второй запуск Playwright
// содержит только проверку виджета на компьютере с включённой нагрузкой.
function series() {
  const perf = profiles(true);
  const { series, build, sourceHash, generatorHash, datasetHash, revision, node } = JSON.parse(perf[0].split('\n')[0].slice(6));
  const identity = { series, build, sourceHash, generatorHash, datasetHash, revision, node, buildId: 'web1' };
  const titles = [
    'SRCH1. HTTP через сессии клиента и сотрудника, база знаний, идеи и палитра',
    'SRCH1: решения виджета, порядок и пустая выдача HTTP',
    'SRCH1: HTTP-профиль различает пустые ответы и ограничение с кодом 200',
    'SRCH1 12. К1, uz, состояние прошлого обращения', 'SRCH1 12. К2, ru, состояние прошлого обращения',
    'SRCH1 12. К3, en, состояние прошлого обращения', 'SRCH1 13. С1, выбор автора и адресата с клавиатуры',
    'SRCH1 13. С2, выбор автора и адресата с клавиатуры',
  ];
  let time = 0;
  function attempt(project: string, index: number, load = false) {
    const test = titles[index], pass = project === (index === 3 ? 'phone' : 'desktop');
    const run = 'web' + time;
    const at = new Date(time).toISOString();
    const records: string[] = [], completed: object[] = [];
    function request(profile: string, count: number, users: number, rps?: number) {
      const quotaProbe = count === 31, bad = count === 2, measure = count === 10 || count >= 200;
      const settings = { profile, count, quotaProbe, rps, parallel: rps ? undefined : 8,
        expectedStatus: bad ? 1 : measure ? 'measure' : 0, ok: !bad, exitCode: bad ? 1 : 0 };
      completed.push(settings);
      const organizations = users === 100 ? 10 : users;
      const distribution = (n: number) => ({ min: count / n, max: count / n });
      const useful = count - Number(quotaProbe);
      const startedAt = new Date(time += 21000).toISOString();
      records.push(JSON.stringify({ ...settings, series, run, buildId: 'web1', clock: 'worker', startedAt,
        users, perUser: distribution(users), ...(count > 1 && { organizations, perOrg: distribution(organizations) }),
        errors: 0, invalid: 0, limited: Number(quotaProbe), limited200: Number(quotaProbe), timeouts: 0, skipped: 0,
        httpErrors: 0, transportErrors: 0, dryRun: false, mismatches: bad ? 2 : 0, timeoutMs: 5000,
        empty: measure ? count / 2 : useful, numbersChecked: measure ? count : 0, sent: count, useful, p95: 499,
        ...(rps && { seconds: count / rps, details: false, maxInFlight: 128, scheduled: { p95: 500 },
          completed: count, usefulInWindow: useful, tail: 0, drainMs: 0,
          backlog: Array(Math.floor(count / rps / 5)).fill(0), windowRps: load && measure ? [rps, rps, rps] : [],
          boundaries: [5, 10, 15, 20].filter(second => second <= count / rps).map(second => ({
            second, planned: rps * second, started: rps * second, completed: rps * second, useful: rps * second,
            pending: 0, earlyStarts: 0, skipped: 0, notStarted: 0, oldest: null,
          })) }),
      }));
    }
    if (pass && index === 0) for (const name of ['kb-portal', 'ideas', 'palette']) request(name, 1, 1, 1);
    if (pass && index === 1) {
      request('widget', 2, 2, 2);
      if (load) for (const rate of [10, 25, 50]) request('widget', rate * 20, 100, rate);
      else request('widget', 10, 2, 5);
    }
    if (pass && index === 2) {
      for (const name of ['tickets', 'kb-widget']) request(name, 40, 2);
      request('widget', 31, 1, 5);
    }
    return [...records, 'SRCH1_MANIFEST ' + JSON.stringify({
      ...identity, run, at, ended: new Date(time += 22000).toISOString(), kind: index < 3 ? 'http' : 'browser',
      project, test, status: pass ? 'passed' : 'skipped', pass, unchanged: true, retry: 0, completed,
      settings: { clock: 'worker', load, details: false },
    })].join('\n');
  }
  const browser = ['phone', 'desktop', 'narrow'].flatMap(project => titles.map((_, i) => attempt(project, i))).join('\n');
  return [...perf, browser, attempt('desktop', 1, true)];
}

test('полная серия засчитывает ровно штатные пропуски, отрицательные контроли и проверку квоты', () => {
  const logs = series();
  expect(recountProfiles(logs).report).toMatchObject({
    ok: true, passed: 44, windows: 18, buildId: 'web1', browser: { passed: 8, skipped: 16 },
    http: { steps: 3, windows: 9, useful: 1700, empty: 850 },
  });
  for (const [i, before, after] of [
    [0, '"dropped":0', '"dropped":1'], [1, '"soundex":true', '"soundex":false'], [2, '"max":10', '"max":11'],
    [1, '"host":0', '"host":1'], [0, '"code":"P01"', '"code":"P02"'],
    [3, '"status":"skipped"', '"status":"passed"'], [3, '"limited200":1', '"limited200":0'],
    [3, '"retry":0', '"retry":1'], [3, '"load":false', '"load":true'], [3, '"project":"phone"', '"project":"narrow"'],
    [4, '"buildId":"web1"', '"buildId":"web2"'], [4, '"unchanged":true', '"unchanged":false'],
    [4, '"mismatches":2', '"mismatches":0'], [4, '"numbersChecked":200', '"numbersChecked":199'],
    [4, '"p95":500', '"p95":500.01'], [4, '"invalid":0', '"invalid":1'], [4, '"limited200":0', '"limited200":1'],
    [4, '"earlyStarts":0', '"earlyStarts":1'], [4, '"details":false', '"details":true'],
    [4, 'e'.repeat(64), 'a'.repeat(64)], [4, '"expectedStatus":1', '"expectedStatus":0'],
  ] as const) {
    const changed = logs.with(i, logs[i].replaceAll(before, after));
    expect(recountProfiles(changed).report.ok, before).toBe(false);
  }
  expect(recountProfiles(logs.with(3, logs[3] + '\n' + logs[3])).report.ok).toBe(false);
  expect(recountProfiles(logs.with(4, logs[4].split('\n').slice(1).join('\n'))).report.ok).toBe(false);
});

test('серия отвергает перестановку этапов даже при последовательной нумерации и согласованном манифесте', () => {
  const logs = series();
  for (const [i, a, b] of [
    [0, 'P01', 'P02'], [1, 'PostgreSQL #1', 'PostgreSQL #2'], [2, 'подбор', 'палитра'],
  ] as const) {
    const swapped = logs[i].replaceAll(a, '__').replaceAll(b, a).replaceAll('__', b);
    expect(recountProfiles(logs.with(i, swapped)).report.ok, a).toBe(false);
  }
  const http = logs[4].split('\n');
  const start = JSON.parse(http[1]).startedAt;
  for (const override of [{ startedAt: start }, { invalid: 1 }, { limited200: 1 }, { tail: 1 }, { drainMs: 5 }]) {
    const row = { ...JSON.parse(http[2]), ...override };
    expect(recountProfiles(logs.with(4, http.with(2, JSON.stringify(row)).join('\n'))).report.ok).toBe(false);
  }
});

test('HTTP ровно на границе даёт 249 завершений, даже когда итог и отметка генератора зелёные', () => {
  const logs = series();
  const lines = logs[4].split('\n');
  const row = JSON.parse(lines[3]);
  row.boundaries[1] = { ...row.boundaries[1], completed: 499, useful: 499, pending: 1,
    oldest: { dueMs: 9980, startedMs: 9980, finishedMs: 10000, serviceMs: 20, delayMs: 0, afterMs: 0 } };
  row.backlog[1] = 1;
  row.windowRps = [49.8, 50.2, 50];
  const result = recountProfiles(logs.with(4, lines.with(3, JSON.stringify(row)).join('\n')));
  expect(result.report).toMatchObject({ ok: false, passed: 44, http: { steps: 2, windows: 8, useful: 1700 } });
  expect(result.rows).toHaveLength(44);
});

test('пятифайловый режим требует настройки воспроизведения, ресурсы стенда и фактический объём индекса', () => {
  const logs = series();
  for (const [before, after] of [
    ['"cpu":', '"lost":'], ['"cores":8', '"cores":0'], ['"hostMemoryMiB":', '"lost":'], ['"pgImage":', '"lost":'],
    ['"tmpfs":', '"lost":'], ['"tmpfs":false', '"tmpfs":true'], ['"settings":{"jit"', '"lost":{"jit"'],
    ['"work_mem":', '"lost":'], ['"worker"', '"timer"'], ['"extended":"off"', '"extended":"on"'],
    ['"searchOnly":false', '"searchOnly":true'], ['"suggestPairs":false', '"suggestPairs":true'],
    ['"hub_solutions_v2":3000', '"hub_solutions_v2":2999'], ['"hub_tickets_v2":1000005', '"hub_tickets_v2":1000000'],
  ]) {
    const changed = logs.map(log => log.replaceAll(before, after));
    expect(recountProfiles(changed).report.ok, before).toBe(false);
  }
  const picks = logs[2].replaceAll('"suggestFallback":true', '"suggestFallback":false');
  expect(recountProfiles(logs.with(2, picks)).report.ok).toBe(false);
});

test('наблюдения охватывают все записи, каждый поток успевает начать последний вызов', () => {
  const logs = series();
  for (const [i, before, after] of [
    [0, '03:00:21.100', '03:00:01.101'], [1, '01:00:20.100', '01:00:19.999'],
    [0, '"started":"1970-01-01T03:00:00.000', '"started":"1970-01-01T03:00:00.200'],
    [0, '03:02:06.300', '03:02:10.300'],
  ] as const) {
    const changed = logs.with(i, logs[i].replaceAll(before, after));
    expect(changed[i]).not.toBe(logs[i]);
    expect(recountProfiles(changed).report.ok, before).toBe(false);
  }
});

function withTail(line: string, drainMs: number) {
  const row = JSON.parse(line.replace(/^SRCH1 /, ''));
  row.tail = 1;
  row.drainMs = drainMs;
  row.completed--;
  row.usefulInWindow--;
  row.backlog.fill(1);
  for (const b of row.boundaries) {
    const cut = b.second * 1000, afterMs = b.second === 20 ? drainMs : 0;
    const dueMs = cut - 1000 / (row.offeredRps ?? row.rps);
    b.pending = 1;
    b.completed--;
    b.useful--;
    b.oldest = { dueMs, startedMs: dueMs, finishedMs: cut + afterMs, delayMs: 0, serviceMs: cut + afterMs - dueMs, afterMs };
  }
  return row;
}

test('постоянный остаток допустим при согласованных временах и ожидании его завершения в perf и HTTP', () => {
  const logs = series();
  const http = logs[4].split('\n'), pilot = logs[0].split('\n');
  const perf = (ms: number) => pilot.with(12, 'SRCH1 ' + JSON.stringify(withTail(pilot[12], ms))).join('\n');
  expect(recountProfiles(logs.with(0, perf(0.5))).report.ok).toBe(true);
  expect(recountProfiles(logs.with(0, perf(2))).report.ok).toBe(false);
  for (const i of [1, 3]) {
    const delayed = http.with(i, JSON.stringify(withTail(http[i], 3000))).join('\n');
    expect(recountProfiles(logs.with(4, delayed)).report.ok).toBe(false);
  }
  const valid = withTail(http[3], 0);
  const verify = (row: object) => recountProfiles(logs.with(4, http.with(3, JSON.stringify(row)).join('\n'))).report.ok;
  expect(verify(valid)).toBe(true);
  for (const override of [
    { afterMs: 15 }, { delayMs: 1 }, { serviceMs: 25 }, { startedMs: 20000, delayMs: 20, serviceMs: 0 },
    { finishedMs: 22000, serviceMs: 2020 },
  ]) {
    const row = structuredClone(valid);
    Object.assign(row.boundaries[3].oldest, override);
    expect(verify(row)).toBe(false);
  }
  Object.assign(valid.boundaries[0].oldest, { finishedMs: 10000, afterMs: 5000, serviceMs: 5020 });
  expect(verify(valid)).toBe(false);
});

test('пары сохраняют порядок, подписи архивов и одинаковые счётчики двух повторов при стабильной выдаче', () => {
  const logs = series();
  const pilot = logs[0].split('\n');
  const verify = (lines: string[]) => recountProfiles(logs.with(0, lines.join('\n'))).report;
  const swapped = pilot.with(46, pilot[46].replace('"ru"', '"uz"').replaceAll('666', '334'))
    .with(47, pilot[47].replace('"uz"', '"ru"').replaceAll('334', '666'));
  expect(verify(swapped).ok).toBe(false);
  for (const field of ['file', 'sha256']) expect(verify(pilot.with(45, pilot[45].replace(field, 'lost'))).ok).toBe(false);
  for (const i of [58, 60, 61]) pilot[i] = pilot[i].replace('"sqlEmpty":0,"tsEmpty":0', '"sqlEmpty":1,"tsEmpty":1');
  expect(verify(pilot).ok).toBe(false);
  expect(recountProfiles(logs).report.pairs[0]).toMatchObject({
    snapshot: 'd'.repeat(16), sha256: '1'.repeat(64), file: expect.stringMatching(/^pairs-.*-1\.jsonl\.gz$/),
  });
});
