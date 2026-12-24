// node scripts/load/srch1-recount.mjs pilot.log suggest.log picks.log --out новая-серия.jsonl
// node scripts/load/srch1-recount.mjs pilot.log suggest.log picks.log browser.log http.log --out новая-серия.jsonl
// node scripts/load/srch1-recount.mjs --journal docs/plans/SRCH1-measurements.jsonl
// Независимая сверка по таблице SRCH1-remaining. Пределы и pass из журнала не заменяют проверку чисел.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual, parseArgs, stripVTControlCharacters } from 'node:util';

const client = [300, 600], queue = [50, 200], staff = [400, 800];
const limits = {
  P01: client, P02: client, P03: client, P04: queue, P05: queue, P06: queue,
  P07: staff, P08: staff, P09: staff, P10: [500], P11: [500],
  T01: queue, T02: client, T03: staff, T04: [150], T05: [500],
  F01: ['P05'], F02: ['P02'], F03: [500],
};
const streams = { L01: 'postgres', L02: 'typesense', L03: 'fallback' };
const repeats = [1, 2];
const keys = [...Object.keys(limits), ...Object.keys(streams)].flatMap(code => repeats.map(n => code + '.' + n));
const identity = ({ build, series, run }) => ({ build, series, run });
const present = value => typeof value === 'string' && value.trim().length > 0;
const shared = ['series', 'build', 'revision', 'sourceHash', 'generatorHash', 'datasetHash', 'node'];

function checks(errors, key) {
  function test(valid, field, value, expected) {
    if (!valid) errors.push(key + ' ' + field + '=' + JSON.stringify(value) + ', требуется ' + expected);
  }
  return {
    test,
    equal: (field, value, expected) => test(isDeepStrictEqual(value, expected), field, value, JSON.stringify(expected)),
    ms(field, value, max = Infinity) {
      test(Number.isFinite(value) && value >= 0 && value <= max, field, value, '0 <= мс <= ' + max);
    },
  };
}

function summary(check, prefix, s, count, mode, limit) {
  const { equal, ms, test } = check;
  equal(prefix + 'count', s?.count, count);
  if (!s) return;
  ms(prefix + 'p95', s.p95, limit);
  for (const field of ['errors', 'timeouts', 'limited', 'poolTimeouts', 'unavailable']) equal(prefix + field, s[field], 0);
  if (s.mode !== undefined) equal(prefix + 'mode', s.mode, mode);
  equal(prefix + 'indexed', s.indexed, mode === 'postgres' ? 0 : count);
  equal(prefix + 'indexFailures', s.indexFailures, mode === 'fallback' ? count : 0);
  if (mode === 'typesense') {
    equal(prefix + 'indexOnly.count', s.indexOnly?.count, count);
    test(Number.isInteger(s.indexSuccesses) && s.indexSuccesses >= count, prefix + 'indexSuccesses', s.indexSuccesses, '>= ' + count);
  } else {
    equal(prefix + 'indexSuccesses', s.indexSuccesses, 0);
    equal(prefix + 'indexOnly', s.indexOnly, null);
  }
}

function pair(check, row, mode, limit, alarm, { picks = false, requireMinimum = false }) {
  for (const name of ['single', 'parallel']) {
    const s = row[name];
    summary(check, name + '.', s, 40, mode, name === 'single' ? limit : alarm);
    if (!s) continue;
    check.test(Number.isInteger(s.queries) && s.queries >= 1 && (picks || s.queries <= 25),
      name + '.queries', s.queries, picks ? '>= 1' : '1..25');
    if (requireMinimum) {
      check.test(Number.isInteger(s.minQueries) && s.minQueries >= 1 && s.minQueries <= s.queries,
        name + '.minQueries', s.minQueries, '1..' + s.queries);
      // Оба края диапазона должны встретиться хотя бы один раз.
      const min = 39 * s.minQueries + s.queries, max = 39 * s.queries + s.minQueries;
      check.test(Number.isInteger(s.sqlTotal) && s.sqlTotal >= min && s.sqlTotal <= max,
        name + '.sqlTotal', s.sqlTotal, min + '..' + max);
    }
    if (picks) check.equal(name + '.empty', s.empty, 0);
  }
}

function stream(check, s, rate, mode) {
  const count = rate * 20;
  summary(check, 'load.', s, count, mode, 500);
  if (!s) return 0;
  check.test(!Object.hasOwn(s, 'shift'), 'shift', s.shift, 'без диагностики');
  for (const [field, expected] of Object.entries({ offeredRps: rate, seconds: 20, warmup: 5, useful: count })) {
    check.equal(field, s[field], expected);
  }
  check.equal('scheduled.count', s.scheduled?.count, count);
  return windowsPassed(check, s, rate);
}

function windowsPassed(check, s, rate) {
  const { equal, ms, test } = check;
  ms('scheduled.p95', s.scheduled?.p95, 500);
  ms('drainMs', s.drainMs);
  equal('backlog.length', s.backlog?.length, 4);
  equal('boundaries.length', s.boundaries?.length, 4);
  equal('windowRps.length', s.windowRps?.length, 3);
  let windows = 0;
  let previous;
  for (let i = 0; i < 4; i++) {
    const second = (i + 1) * 5;
    const planned = rate * second;
    const pending = s.backlog?.[i];
    const completed = planned - pending;
    test(Number.isInteger(pending) && pending >= 0 && pending <= planned, 'backlog[' + i + ']', pending, '0..' + planned);
    const b = s.boundaries?.[i], key = 'boundaries[' + i + '].';
    for (const [field, value] of Object.entries({ second, planned, completed, useful: completed, pending, skipped: 0, earlyStarts: 0 })) {
      equal(key + field, b?.[field], value);
    }
    test(Number.isInteger(b?.notStarted) && b.notStarted >= 0 && b.notStarted <= pending,
      key + 'notStarted', b?.notStarted, '0..' + pending);
    equal(key + 'started', b?.started, planned - b?.notStarted);
    const oldest = b?.oldest, cut = second * 1000;
    // До завершения старейшего ответа ни нулевой остаток, ни более поздний слот невозможны.
    if (previous?.finishedMs >= cut) {
      for (const field of ['dueMs', 'startedMs', 'finishedMs']) equal(key + 'oldest.' + field, oldest?.[field], previous[field]);
    }
    previous = oldest;
    if (!pending) equal(key + 'oldest', oldest, null);
    else {
      const { dueMs, startedMs, finishedMs, delayMs, serviceMs, afterMs } = oldest ?? {};
      // В первом журнале без tail время округлялось до тысячных миллисекунды.
      const epsilon = s.tail === undefined && !s.profile ? 0.00101 : 1e-5;
      test([dueMs, startedMs, finishedMs, delayMs, serviceMs, afterMs].every(n => Number.isFinite(n) && n >= 0)
        && dueMs < cut && startedMs >= dueMs && finishedMs >= startedMs && finishedMs >= cut
        && Math.abs(startedMs - dueMs - delayMs) <= epsilon && Math.abs(finishedMs - startedMs - serviceMs) <= epsilon
        && Math.abs(finishedMs - cut - afterMs) <= epsilon
        && (startedMs >= cut ? b?.notStarted > 0 : b?.notStarted < pending), key + 'oldest', oldest, 'согласованные времена и старт');
    }
    if (i === 3) {
      equal('completed', s.completed, completed);
      equal('usefulInWindow', s.usefulInWindow, completed);
      // В первом историческом журнале поле tail отсутствовало.
      if (s.tail !== undefined || s.profile) equal('tail', s.tail, pending);
      if (!pending) equal('drainMs', s.drainMs, 0);
      else test(s.drainMs >= oldest?.afterMs, 'drainMs', s.drainMs, '>= ' + oldest?.afterMs);
    }
    if (!i) continue;
    const field = 'windowRps[' + (i - 1) + ']';
    // Завершённые с ошибкой попадают в completed, но не в полезную скорость окна.
    const actual = (s.boundaries?.[i]?.useful - s.boundaries?.[i - 1]?.useful) / 5;
    equal(field, s.windowRps?.[i - 1], actual);
    test(actual >= rate, field, actual, '>= ' + rate);
    if (actual >= rate && actual === s.windowRps?.[i - 1]) windows++;
  }
  return windows;
}

export function recount(rows) {
  const errors = [], missing = [], duplicates = [], failed = [];
  const requireMinimum = rows.some(r => r.queryBounds || r.single?.minQueries !== undefined
    || r.parallel?.minQueries !== undefined || r.load?.minQueries !== undefined);
  const id = identity(rows[0] ?? {});
  const same = present(id.build) && ((id.series === undefined && id.run === undefined) || (present(id.series) && present(id.run)))
    && rows.every(row => isDeepStrictEqual(identity(row), id));
  if (!same) errors.push('Разные или пустые build/series/run');
  const groups = Map.groupBy(rows, row => row.code + '.' + row.repeat);
  const counts = { P: 0, T: 0, F: 0, L: 0 };
  let windows = 0, passed = 0;
  for (const key of groups.keys()) {
    if (!keys.includes(key)) {
      failed.push(key);
      errors.push('Лишняя строка ' + key);
    }
  }
  for (const key of keys) {
    const group = groups.get(key);
    if (!group || group.length !== 1) {
      (group ? duplicates : missing).push(key);
      errors.push((group ? 'Повтор ' : 'Пропуск ') + key);
      continue;
    }
    const row = group[0];
    const { code, repeat } = row;
    const start = errors.length;
    const check = checks(errors, key);
    check.test(repeats.includes(repeat) && typeof code === 'string', 'repeat', repeat, '1 или 2');
    if (Object.hasOwn(streams, code)) {
      windows += stream(check, row.load, 50, streams[code]);
    } else {
      const [base, alarm] = limits[code];
      let limit = base;
      if (typeof base === 'string') {
        const baseline = groups.get(base + '.' + repeat);
        const s = baseline?.length === 1 ? baseline[0].single : null;
        summary(check, base + '.single.', s, 40, 'postgres');
        limit = s?.p95 + 2;
      }
      const mode = { P: 'postgres', T: 'typesense', F: 'fallback' }[code[0]];
      pair(check, row, mode, limit, alarm, { requireMinimum });
    }
    check.equal('pass', row.pass, true);
    if (same && errors.length === start) {
      counts[code[0]]++;
      passed++;
    } else failed.push(key);
  }
  return { ...id, passed, counts, windows, missing, duplicates, failed, errors, ok: !errors.length };
}

function requireLog(valid, message) {
  if (!valid) throw new Error(message);
}

function parseProfile(log) {
  const records = [], manifests = [];
  for (const line of stripVTControlCharacters(log).split(/\r?\n/)) {
    const match = line.match(/(?:^|\s)SRCH1(_MANIFEST)?\s+(\{.*)$/);
    if (!match) continue;
    requireLog(!manifests.length, 'Найдены записи после SRCH1_MANIFEST');
    (match[1] ? manifests : records).push(JSON.parse(match[2]));
  }
  requireLog(manifests.length === 1, 'Нужен один SRCH1_MANIFEST на профиль');
  const [end] = manifests;
  requireLog(end.unchanged === true, 'Изменились исходники во время замера');
  const { settings, completed, index, unchanged, ended, resources, records: total, ...start } = end;
  const test = settings?.dataset?.test;
  requireLog(unchanged && present(ended) && present(index?.version) && isDeepStrictEqual(records.shift(), { ...start, ...settings }),
    'Нет начала, индекса или завершения профиля ' + test);
  const { build, series, run, sourceHash, generatorHash, datasetHash } = end;
  const from = Date.parse(start.at), to = Date.parse(ended);
  // Старые журналы не имели отдельной подписи набора и последовательных номеров строк.
  if (datasetHash !== undefined || total !== undefined || resources !== undefined) {
    requireLog(/^[a-f0-9]{64}$/.test(datasetHash) && total === records.length && records.every((r, i) => {
      const at = Date.parse(r.recordedAt);
      return r.order === i + 1 && at >= (i ? Date.parse(records[i - 1].recordedAt) : from) && at <= to;
    }), 'Неверная подпись набора, время или порядок строк ' + test);
  }
  requireLog(end.kind === 'perf' && [series, run, sourceHash, generatorHash, end.revision, end.node].every(present)
    && [sourceHash, generatorHash].every(hash => /^[a-f0-9]{64}$/.test(hash))
    && createHash('sha256').update(sourceHash + generatorHash + (datasetHash ?? '')).digest('hex').slice(0, 16) === build
    && records.every(r => isDeepStrictEqual(identity(r), identity(end))), 'Разные или пустые build/series/run в ' + test);
  requireLog(settings.repeats === 2 && settings.withIndex === true && settings.requireIndex === true && settings.skipThroughput === false
    && settings.hybridOnly === false && settings.suggestShift === 0 && settings.suggestDetails === false
    && ['timer', 'worker'].includes(settings.clock), 'Неполный или диагностический профиль ' + test);
  const actual = [];
  for (const { name, code, repeat, pass, single, parallel, warm, offeredRps, mode, locale, count, sqlOnly, tsOnly } of records) {
    const base = { name, code, repeat, pass };
    if (single && parallel) actual.push({ ...base, modes: [single.mode, parallel.mode] });
    else if (warm) actual.push({ ...base, warmup: true, modes: [warm.mode] });
    else if (offeredRps) actual.push({ ...base, offeredRps, modes: [mode] });
    else if (locale === 'all') actual.push({ ...base, pairs: count, sqlOnly, tsOnly });
  }
  requireLog(isDeepStrictEqual(JSON.parse(JSON.stringify(actual)), completed), 'Не совпадает состав SRCH1_MANIFEST в ' + test);
  return { test, settings, records, start, from, to, indexVersion: index.version, documents: index.documents, resources };
}

// Принимаем каждый ключ ровно один раз. Ошибка прогрева исключает все три связанные ступени.
function one(rows, fields, check) {
  const found = rows.filter(row => Object.entries(fields).every(([k, v]) => row[k] === v));
  check.equal('строк ' + JSON.stringify(fields), found.length, 1);
  return found[0] ?? {};
}

const providers = { PostgreSQL: 'postgres', Typesense: 'typesense' };

function steps(rows, errors) {
  const result = { steps: 0, fallback: 0, warmups: 0 };
  checks(errors, 'Ступени').equal('строк', rows.length, 24);
  for (const [provider, mode] of Object.entries({ ...providers, 'Диагностика отката': 'fallback' })) {
    for (const repeat of repeats) {
      const name = provider + ' #' + repeat;
      const check = checks(errors, name + ' прогрев');
      const before = errors.length;
      const { warm } = one(rows.filter(r => r.warm), { name }, check);
      summary(check, '', warm, 16, mode);
      if (mode === 'fallback') {
        const diagnostic = warm?.diagnostic;
        check.equal('pass', diagnostic?.pass, true);
        check.equal('attempts.length', diagnostic?.attempts?.length, 16);
        for (let i = 0; i < 16; i++) {
          const a = diagnostic?.attempts?.[i];
          check.equal('reason[' + i + ']', a?.reason, i < 5 ? 'unreachable' : 'breaker_open');
          check.equal('open[' + i + ']', a?.state?.open, i >= 4);
        }
      }
      const ready = before === errors.length;
      if (ready) result.warmups++;
      for (const offeredRps of [10, 25, 50]) {
        const count = errors.length;
        const step = checks(errors, name + ' ' + offeredRps + '/с');
        const row = one(rows, { name, offeredRps }, step);
        stream(step, row, offeredRps, mode);
        step.equal('pass', row.pass, true);
        if (ready && errors.length === count) result[mode === 'fallback' ? 'fallback' : 'steps']++;
      }
    }
  }
  return result;
}

function picks(rows, errors) {
  const check = checks(errors, 'Подбор');
  check.equal('строк', rows.length, 9);
  one(rows, { total: 1000, collisions: 250 }, check);
  let passed = 0;
  for (const [provider, mode] of Object.entries(providers)) {
    for (const repeat of repeats) {
      const start = errors.length;
      for (const name of ['подбор', 'палитра']) {
        const check = checks(errors, provider + ' #' + repeat + ' ' + name);
        const row = one(rows, { name, provider, repeat }, check);
        pair(check, row, mode, name === 'подбор' ? 250 : Infinity, Infinity, { picks: true });
        if (name === 'палитра') {
          check.equal('single.first.count', row.single?.first?.count, 40);
          check.ms('single.first.p95', row.single?.first?.p95, 400);
        }
      }
      if (errors.length === start) passed++;
    }
  }
  return passed;
}

function pairs(rows, errors, full) {
  const totals = [];
  const snapshot = rows[0]?.snapshot;
  const reference = new Map();
  checks(errors, 'Пары').equal('строк', rows.length, 24);
  for (const repeat of repeats) {
    const check = checks(errors, 'Пары #' + repeat);
    const meta = one(rows, { repeat, indexed: 1000 }, check);
    check.equal('unstableTop', meta.unstableTop, repeat === 1 ? null : []);
    check.equal('texts', meta.texts, 104);
    check.equal('combinations', meta.combinations, 208);
    check.equal('differentTexts', meta.differentTexts, 0);
    check.equal('differentCombinations', meta.differentCombinations, 0);
    if (full) {
      check.test(/^[a-f0-9]{16}$/.test(snapshot), 'snapshot', snapshot, 'хеш снимка');
      check.equal('file', meta.file, 'pairs-' + meta.build + '-' + snapshot + '-' + repeat + '.jsonl.gz');
      check.test(/^[a-f0-9]{64}$/.test(meta.sha256), 'sha256', meta.sha256, 'SHA-256');
      if (repeat === 2) check.test(meta.sha256 !== totals[0].sha256, 'sha256', meta.sha256, 'отдельный архив повтора');
    }
    const subsets = ['all', 'ru', 'uz', 1, 2, 3, 4, 5, 6, 7, 8];
    const parts = subsets.map(label => {
      const field = typeof label === 'string' ? 'locale' : 'group';
      const row = one(rows, { repeat, [field]: label }, check);
      const part = checks(errors, 'Пары #' + repeat + ' ' + label);
      part.equal('count', row.count, { all: 1000, ru: 666, uz: 334 }[label] ?? 125);
      for (const key of ['sqlOnly', 'tsOnly', 'missingParts', 'dropped']) part.equal(key, row[key], 0);
      part.equal('tsEmpty', row.tsEmpty, row.sqlEmpty);
      part.test(Number.isInteger(row.sqlEmpty) && row.sqlEmpty >= 0 && row.sqlEmpty <= row.count, 'sqlEmpty', row.sqlEmpty, '0..' + row.count);
      if (full) {
        part.test(Number.isInteger(row.sameTop) && row.sameTop >= row.sqlEmpty && row.sameTop <= row.count,
          'sameTop', row.sameTop, 'число совпадающих троек, включая пустые');
        const stable = [row.sqlEmpty, row.tsEmpty, row.sameTop];
        if (repeat === 1) reference.set(label, stable);
        else part.equal('sqlEmpty/tsEmpty/sameTop', stable, reference.get(label));
      }
      return row;
    });
    for (const row of [meta, ...parts]) {
      check.equal('partsVerified', row.partsVerified, true);
      check.test(present(snapshot) && row.snapshot === snapshot, 'snapshot', row.snapshot, snapshot);
    }
    const { count, sqlOnly, tsOnly, sqlEmpty, tsEmpty, sameTop } = parts[0];
    for (const group of [parts.slice(1, 3), parts.slice(3)]) {
      check.equal('сумма sqlEmpty', group.reduce((sum, r) => sum + r.sqlEmpty, 0), sqlEmpty);
      if (full) check.equal('сумма sameTop', group.reduce((sum, r) => sum + r.sameTop, 0), sameTop);
    }
    totals.push({ repeat, count, sqlOnly, tsOnly, sqlEmpty, tsEmpty, sameTop,
      ...(full && { snapshot, file: meta.file, sha256: meta.sha256 }) });
  }
  return totals;
}

// Даже при нулевых missed сверяем шкалу времени и накопительные счётчики Docker.
function completeObservations({ resources, from, to, records }) {
  if (resources?.comparable !== true) return false;
  const { intervalMs, durationMs, missed, samples, absolute } = resources;
  if (absolute !== undefined && absolute !== true) return false;
  const start = Date.parse(resources.started);
  if (intervalMs !== 5000 || !Number.isSafeInteger(durationMs) || !(start >= from && start + durationMs <= to)
    || !(start <= Date.parse(records[0]?.recordedAt) && Date.parse(records.at(-1)?.recordedAt) <= start + durationMs + 1)
    || !Array.isArray(samples) || !samples.length || samples.length !== Math.floor(durationMs / intervalMs)
    || !['host', 'postgres', 'typesense'].every(key => missed?.[key] === 0)) return false;
  const valid = n => Number.isFinite(n) && n >= 0;
  return samples.every((s, i) => {
    const previous = samples[i - 1];
    if (!Number.isSafeInteger(s?.elapsedMs) || s.elapsedMs > durationMs) return false;
    if (absolute) {
      // Не переносим наблюдение на другую границу. Следующий отсчёт может вернуться к плану.
      const delay = s.elapsedMs - (i + 1) * intervalMs;
      if (s.boundary !== i + 1 || delay < 0 || delay >= 1000) return false;
    } else {
      // В старом формате setInterval допускает задержку, а elapsedMs округлялся.
      if (s.boundary !== undefined || s.elapsedMs - (previous?.elapsedMs ?? 0) < intervalMs - 1
        || s.elapsedMs >= (i + 2) * intervalMs) return false;
    }
    if (![s.hostCpuPct, s.hostFreeMiB, s.generatorCpuMs, s.rssMiB].every(valid) || s.hostCpuPct > 100) return false;
    return ['postgres', 'typesense'].every(role => {
      const usage = s[role];
      return valid(usage?.cpuPct) && valid(usage.memoryPct) && ['readBytes', 'writtenBytes'].every(field =>
        Number.isSafeInteger(usage[field]) && usage[field] >= (previous?.[role]?.[field] ?? 0));
    });
  });
}

const widget = 'SRCH1: решения виджета, порядок и пустая выдача HTTP';
const sessions = 'SRCH1. HTTP через сессии клиента и сотрудника, база знаний, идеи и палитра';
const quota = 'SRCH1: HTTP-профиль различает пустые ответы и ограничение с кодом 200';
const phone = 'SRCH1 12. К1, uz, состояние прошлого обращения';
const scenarios = [
  sessions, widget, quota, phone, 'SRCH1 12. К2, ru, состояние прошлого обращения',
  'SRCH1 12. К3, en, состояние прошлого обращения', 'SRCH1 13. С1, выбор автора и адресата с клавиатуры',
  'SRCH1 13. С2, выбор автора и адресата с клавиатуры',
];

// В Playwright каждый тест и каждый предусмотренный пропуск имеют свой манифест.
// Профили HTTP печатаются до afterEach. Не выбираем лучший из повторных запусков.
function parseWeb(log, errors) {
  const attempts = [];
  let rows = [];
  for (const line of stripVTControlCharacters(log).split(/\r?\n/)) {
    const manifest = line.match(/(?:^|\s)SRCH1_MANIFEST\s+(\{.*)$/);
    if (manifest) {
      attempts.push({ ...JSON.parse(manifest[1]), rows });
      rows = [];
    } else if (/^\s*\{.*"profile"\s*:/.test(line)) rows.push(JSON.parse(line));
  }
  if (rows.length) errors.push('Профиль HTTP без завершающего манифеста');
  return attempts;
}

function httpPlan(title, load) {
  if (title === sessions) return ['kb-portal', 'ideas', 'palette'].map(profile => ({ profile, count: 1, rps: 1 }));
  if (title === widget) return [
    { profile: 'widget', count: 2, rps: 2, negative: true },
    ...(load ? [10, 25, 50] : [5]).map(rps => ({ profile: 'widget', count: rps * (load ? 20 : 2), rps, measure: true })),
  ];
  if (title === quota) return [
    { profile: 'tickets', count: 40, parallel: 8 }, { profile: 'kb-widget', count: 40, parallel: 8 },
    { profile: 'widget', count: 31, rps: 5, quotaProbe: true },
  ];
  return [];
}

function checkHttp(row, expected, load, errors, http) {
  const { profile, count, rps, parallel, negative, measure, quotaProbe = false } = expected;
  const before = errors.length;
  const { equal, ms, test } = checks(errors, 'HTTP ' + profile + ' ' + (parallel ? '×' + parallel : rps + '/с'));
  // Две заведомо неверные проверки пустых ответов и 31-й запрос имеют отдельные ожидания.
  const users = measure && load ? 100 : count === 1 || quotaProbe ? 1 : 2;
  const organizations = users === 100 ? 10 : users;
  const distribution = n => ({ min: count / n, max: count / n });
  const expectedFields = {
    profile, count, rps, parallel, quotaProbe, expectedStatus: negative ? 1 : measure ? 'measure' : 0,
    ok: !negative, exitCode: negative ? 1 : 0, sent: count, useful: count - Number(quotaProbe),
    limited: Number(quotaProbe), limited200: Number(quotaProbe), mismatches: negative ? 2 : 0,
    errors: 0, invalid: 0, timeouts: 0, skipped: 0, httpErrors: 0, transportErrors: 0, dryRun: false,
    timeoutMs: 5000, users, perUser: distribution(users),
    ...(count > 1 && { organizations, perOrg: distribution(organizations) }),
    ...(rps && { seconds: count / rps, details: false, maxInFlight: 128 }),
    ...(profile === 'widget' && { numbersChecked: measure ? count : 0 }),
    ...(measure || negative || parallel ? { empty: measure ? count / 2 : count } : {}),
  };
  for (const [key, value] of Object.entries(expectedFields)) equal(key, row[key], value);
  test(Number.isInteger(row.empty) && row.empty >= 0 && row.empty <= row.useful, 'empty', row.empty, '0..' + row.useful);
  if (!measure || !load) return;
  ms('p95', row.p95, 500);
  http.windows += windowsPassed({ equal, ms, test }, row, rps);
  if (errors.length === before) http.steps++;
  http.useful += row.useful;
  http.empty += row.empty;
}

// Отметки ISO имеют точность 1 мс. Последний вызов не мог завершиться до планового
// старта, а при ненулевом остатке нужно добавить время после последней границы.
function minimumDuration(row, rate) {
  if (!rate) return 0;
  return Math.floor(row.tail ? row.seconds * 1000 + row.drainMs : (row.count - 1) * 1000 / rate);
}

// Номера строк и completed проверены при разборе, здесь сверяем сам порядок с планом.
function verifyProfiles(ordered, errors) {
  const [suggest, pick, pilot] = ordered;
  const check = checks(errors, 'Серия');
  const s = pilot.settings;
  for (const field of ['postgres', 'vector', 'trgm', 'next', 'vitest']) check.test(present(s[field]), field, s[field], 'версия');
  check.test(/^[a-f0-9]{64}$/.test(s.migrations?.hash), 'migrations.hash', s.migrations?.hash, 'SHA-256');
  check.test(/^[a-f0-9]{40}$/.test(pilot.start.revision), 'revision', pilot.start.revision, 'полный хеш HEAD');
  check.equal('clock', s.clock, 'worker');
  check.equal('tmpfs', s.tmpfs, false);
  check.equal('app', s.app, { max: 10, connectMs: 5000, queryMs: 35000 });
  check.equal('auth', s.auth, { max: 4, connectMs: 5000, queryMs: 35000 });
  check.equal('suggest', suggest.settings.dataset, { test: suggest.test, tickets: 200_000, solutions: 1000, embeddings: 'stub' });
  check.equal('picks', pick.settings.dataset, { test: pick.test, organizations: 1000, collisions: 250 });
  check.equal('pilot', s.dataset, { test: pilot.test, tickets: 1_000_000, solutions: 1000, ideas: 10_000, votes: 500_000, embeddings: 'stub' });
  for (const profile of ordered) {
    const verify = checks(errors, profile.test);
    verify.equal('buildId', profile.start.buildId, null);
    verify.equal('extended', profile.settings.extended, profile === suggest ? 'off' : 'on');
    verify.equal('searchOnly', profile.settings.searchOnly, profile === pilot);
    verify.equal('suggestPairs', profile.settings.suggestPairs, profile === pilot);
    verify.equal('suggestFallback', profile.settings.suggestFallback, true);
    const documents = {
      ...(profile !== pick && { hub_solutions_v2: 3000 }),
      ...(profile !== suggest && { hub_orgs_v2: 1002 }),
      ...(profile === pilot && { hub_tickets_v2: 1_000_005, hub_ideas_v2: 21_300 }),
    };
    for (const [name, count] of Object.entries(documents)) verify.equal(name, profile.documents?.[name], count);
    for (const field of ['keyboard', 'soundex', 'pickers', 'palette']) verify.equal(field, profile.settings[field], true);
    verify.equal('disabledGroups', profile.settings.disabledGroups, []);
    let previous = profile.from;
    for (const row of profile.records) {
      const readings = row.single ? [row.single, row.parallel] : row.warm ? [row.warm] : row.offeredRps ? [row] : [];
      for (const r of readings) verify.test(present(r?.mode), 'mode #' + row.order, r?.mode, 'подтверждённый путь');
      const at = Date.parse(row.recordedAt);
      if (row.offeredRps && present(row.recordedAt)) {
        verify.equal('tail #' + row.order, row.tail, row.count - row.completed);
        const minimum = minimumDuration(row, row.offeredRps);
        verify.test(at - previous >= minimum, 'длительность #' + row.order, at - previous, '>= ' + minimum + ' мс');
      }
      previous = at;
    }
  }
  const names = Object.keys(providers);
  check.equal('порядок ступеней', suggest.records.map(r => [r.name, r.offeredRps]),
    [...names, 'Диагностика отката'].flatMap(name => repeats.flatMap(n =>
      [undefined, 10, 25, 50].map(rate => [name + ' #' + n, rate]))));
  check.equal('порядок подбора', pick.records.slice(1).map(r => [r.provider, r.repeat, r.name]),
    names.flatMap(provider => repeats.flatMap(n => ['подбор', 'палитра'].map(name => [provider, n, name]))));
  const group = (prefix, stream, repeat) => [...Object.keys(limits).filter(k => k.startsWith(prefix)), stream]
    .map(code => code + '.' + repeat);
  check.equal('порядок условий', pilot.records.slice(0, 44).map(r => r.code + '.' + r.repeat), [
    ...repeats.flatMap(n => group('P', 'L01', n)),
    ...repeats.flatMap(n => [...group('T', 'L02', n), ...group('F', 'L03', n)]),
  ]);
  check.equal('порядок пар', pilot.records.slice(44, -1).map(r => [r.repeat, r.locale ?? r.group ?? r.indexed]),
    repeats.flatMap(n => [1000, 'ru', 'uz', 'all', 1, 2, 3, 4, 5, 6, 7, 8].map(label => [n, label])));
  check.equal('итог', pilot.records.at(-1)?.name, '44 условия SRCH1');
}

function webSeries(logs, ordered, errors) {
  const [suggest, , pilot] = ordered;
  const browser = { passed: 0, skipped: 0 }, http = { steps: 0, windows: 0, useful: 0, empty: 0 };
  const runs = new Set(ordered.map(p => p.start.run));
  const { clock } = pilot.settings;
  let ended = -Infinity, buildId;
  for (const [index, log] of logs.entries()) {
    const load = index === 1;
    const attempts = parseWeb(log, errors);
    const projects = load ? ['desktop'] : ['phone', 'desktop', 'narrow'];
    const required = new Set(projects.flatMap(project => (load ? [widget] : scenarios).map(title => project + ' ' + title)));
    checks(errors, load ? 'HTTP' : 'Браузер').equal('манифестов', attempts.length, required.size);
    for (const a of attempts) {
      const key = a.project + ' ' + a.test;
      const { test, equal } = checks(errors, key);
      test(required.delete(key), 'сценарий', key, 'ровно одна попытка');
      const active = a.project === (a.test === phone ? 'phone' : 'desktop');
      const kind = [sessions, widget, quota].includes(a.test) ? 'http' : 'browser';
      buildId ??= a.buildId;
      test(present(buildId) && /^[\w.-]{1,128}$/.test(buildId), 'BUILD_ID', buildId, 'идентификатор сборки');
      equal('buildId', a.buildId, buildId);
      for (const field of shared) equal(field, a[field], pilot.start[field]);
      test(present(a.run) && !runs.has(a.run), 'run', a.run, 'новый запуск');
      runs.add(a.run);
      equal('kind', a.kind, kind);
      equal('settings', a.settings, { clock, load, details: false });
      equal('retry', a.retry, 0);
      equal('unchanged', a.unchanged, true);
      equal('status', a.status, active ? 'passed' : 'skipped');
      equal('pass', a.pass, active);
      if (!load && a.pass === true && a.status === 'passed') browser.passed++;
      if (!load && a.pass === false && a.status === 'skipped') browser.skipped++;
      const start = Date.parse(a.at);
      test(start >= ended && start < Date.parse(a.ended), 'at', a.at, 'последовательный запуск');
      ended = Date.parse(a.ended);
      const plan = active ? httpPlan(a.test, load) : [];
      equal('профилей', a.rows.length, plan.length);
      const completed = a.rows.map(({ profile, rps, parallel, quotaProbe, count, ok, exitCode, expectedStatus }) =>
        ({ profile, rps, parallel, quotaProbe, count, ok, exitCode, expectedStatus }));
      equal('completed', a.completed, JSON.parse(JSON.stringify(completed)));
      let earliest = start;
      for (const [i, row] of a.rows.entries()) {
        for (const field of ['series', 'run', 'buildId']) equal(field, row[field], a[field]);
        equal('clock', row.clock, clock);
        const at = Date.parse(row.startedAt);
        const duration = minimumDuration(row, row.rps);
        test(at >= earliest && at + duration <= ended, 'startedAt', row.startedAt, 'внутри запуска без пересечений');
        earliest = at + duration;
        if (plan[i]) checkHttp(row, plan[i], load, errors, http);
      }
    }
    for (const key of required) errors.push('Нет манифеста ' + key);
  }
  checks(errors, 'Серия').test(ended <= suggest.from, 'ended', ended, 'HTTP до начала ступеней');
  return { buildId, browser, http };
}

function validResource(field, value) {
  if (field === 'cpu' || field === 'pgImage') return present(value);
  if (field === 'cores' || field === 'hostMemoryMiB') return Number.isSafeInteger(value) && value > 0;
  if (field === 'tmpfs') return typeof value === 'boolean';
  if (field === 'settings') {
    return ['max_connections', 'shared_buffers', 'work_mem', 'maintenance_work_mem', 'effective_cache_size',
      'random_page_cost', 'effective_io_concurrency', 'jit', 'max_parallel_workers_per_gather'].every(k => present(value?.[k]));
  }
  return ['max', 'connectMs', 'queryMs'].every(k => Number.isSafeInteger(value?.[k]) && value[k] > 0);
}

export function recountProfiles(logs) {
  const full = logs.length === 5;
  const profiles = (full ? logs.slice(0, 3) : logs).map(parseProfile);
  const profile = name => profiles.find(p => p.test === name + '.test.ts');
  const pilot = profile('pilot-p95'), suggest = profile('suggest-p95'), pick = profile('srch1-picks');
  requireLog(profiles.length === 3 && pilot && suggest && pick, 'Нужны три журнала pilot-p95, suggest-p95 и srch1-picks');
  const versions = ['clock', 'postgres', 'vector', 'trgm', 'migrations', 'next', 'vitest'];
  requireLog(new Set(profiles.map(p => p.start.run)).size === 3
    && profiles.every(p => p.indexVersion === pilot.indexVersion && shared.every(field => p.start[field] === pilot.start[field])
      && versions.every(field => isDeepStrictEqual(p.settings[field], pilot.settings[field]))),
    'Разные серии, версии, часы или повтор запуска');
  const ordered = [suggest, pick, pilot];
  requireLog(ordered.every((p, i) => p.from < p.to && (!i || p.from >= ordered[i - 1].to)), 'Неверные даты или пересечение профилей');
  requireLog(pilot.settings.searchOnly && pilot.settings.suggestPairs && pilot.settings.dataset.tickets === 1_000_000
    && pilot.settings.extended === 'on' && pick.settings.extended === 'on'
    && suggest.settings.suggestFallback && suggest.settings.dataset.tickets === 200_000, 'Неверный набор или режим');
  // Абсолютный таймер и минимум SQL появились в одной версии генератора.
  // Переносим признак в JSONL, чтобы пропуск всех минимумов не маскировался под старый формат.
  const queryBounds = profiles.some(p => p.resources?.absolute === true);
  const rows = pilot.records.filter(r => r.code).map(({ name, code, repeat, build, series, run, pass, order, recordedAt, ...data }) => {
    const key = { code, repeat, build, series, run, pass, order, recordedAt, ...(queryBounds && { queryBounds }) };
    requireLog(present(name), 'Нет названия ' + code);
    return Object.hasOwn(streams, code) ? { ...key, load: data } : { ...key, single: data.single, parallel: data.parallel };
  });
  const result = recount(rows);
  const errors = [...result.errors];
  const check = checks(errors, 'checkConditions');
  const report = one(pilot.records, { name: '44 условия SRCH1' }, check);
  for (const field of ['passed', 'missing', 'duplicates', 'failed', 'ok']) check.equal(field, report[field], result[field]);
  const diagnostics = {
    ...steps(suggest.records, errors), picks: picks(pick.records, errors),
    pairs: pairs(pilot.records.filter(r => !r.code && r !== report), errors, full),
  };
  const incomparable = [];
  for (const field of ['cpu', 'cores', 'hostMemoryMiB', 'app', 'auth', 'settings', 'pgImage', 'tmpfs']) {
    if ((full && !validResource(field, pilot.settings[field]))
      || !profiles.every(p => isDeepStrictEqual(p.settings[field], pilot.settings[field]))) incomparable.push(field);
  }
  for (const p of ordered) {
    if (!completeObservations(p)) incomparable.push('Неполные наблюдения ' + p.test);
  }
  if (full) {
    verifyProfiles(ordered, errors);
    if (incomparable.length) errors.push('Несопоставимые условия серии');
  }
  const web = full ? webSeries(logs.slice(3), ordered, errors) : {};
  return { rows, report: { ...result, ...diagnostics, ...web, errors, ok: !errors.length, comparable: !incomparable.length, incomparable } };
}

function main() {
  const { values, positionals } = parseArgs({ options: { out: { type: 'string' }, journal: { type: 'string' } }, allowPositionals: true });
  const read = file => readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (values.journal) {
    requireLog(!positionals.length && !values.out, 'Журнал читается отдельно');
    const rows = read(values.journal).trim().split(/\r?\n/).map(line => JSON.parse(line));
    for (const group of Map.groupBy(rows, r => JSON.stringify(identity(r))).values()) {
      const result = recount(group);
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
    }
    return;
  }
  const { rows, report } = recountProfiles(positionals.map(read));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
  if (values.out) {
    requireLog(rows.length === 44 && !report.missing.length && !report.duplicates.length, 'Нельзя экспортировать неполную серию');
    writeFileSync(values.out, rows.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' });
  }
}

if (import.meta.main) main();
