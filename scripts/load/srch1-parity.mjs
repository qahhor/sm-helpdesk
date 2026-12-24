// node scripts/load/srch1-parity.mjs <исходный каталог> <кандидат> [--fresh] [--out <новый.jsonl>] [--groups <группы.jsonl>]
// node scripts/load/srch1-parity.mjs --alternatives docs/plans/SRCH1-alternatives.jsonl [--groups <группы.jsonl>]
// Проверка согласованности синтетики. Выбор между альтернативами остаётся за редактором.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';

const same = (a, b) => a.example === b.example && a.locale === b.locale && a.part === b.part;
const changed = (a, b) => a.length !== b.length || a.some((hit, i) => !same(hit, b[i]));
const missing = (a, b) => a.filter(hit => !b.some(other => other.example === hit.example)).length;
const present = (a, b) => a.some(hit => b.some(other => other.example === hit.example));
const lostExact = (a, b) => a.some(hit => !b.some(other => same(hit, other)));

// Внутри снимка номер примера и UUID взаимно однозначны. В другой базе UUID и номер статьи меняются.
function readSeries(dir) {
  const files = readdirSync(dir).filter(name => /^pairs-.*\.jsonl\.gz$/.test(name));
  if (files.length !== 2) throw new Error('Нужно два файла pairs-*.jsonl.gz в ' + dir);
  const ids = new Map();
  const examples = new Map();
  const result = { repeats: [] };
  for (const file of files) {
    const lines = gunzipSync(readFileSync(join(dir, file))).toString().trimEnd().split('\n');
    if (lines.length !== 1000) throw new Error('Нужно 1000 попыток в ' + file);
    const rows = [];
    for (const [i, line] of lines.entries()) {
      const fail = () => { throw new Error('Ошибка парной серии ' + file + ', строка ' + (i + 1)); };
      let row;
      try { row = JSON.parse(line); } catch { fail(); }
      const { build, snapshot, repeat, attempt, group, suffix, locale, slot, sql, ts, index, counts } = row;
      result.build ??= build;
      result.snapshot ??= snapshot;
      if (build !== result.build || snapshot !== result.snapshot || !/^[a-f0-9]{16}$/.test(build)
        || !/^[a-f0-9]{16}$/.test(snapshot) || ![1, 2].includes(repeat)) fail();
      result.repeats[repeat - 1] ??= rows;
      if (result.repeats[repeat - 1] !== rows || !Number.isInteger(attempt) || attempt < 0 || attempt >= 1000
        || rows[attempt] || group !== 1 + attempt % 8 || suffix !== attempt % 13 || slot !== attempt % 4
        || locale !== (attempt % 3 === 0 ? 'uz' : 'ru') || !Array.isArray(index) || index[0]?.source !== 'direct'
        || index.some(list => !Array.isArray(list.hits))
        || counts?.dropped !== 0 || counts.missingParts !== 0) fail();
      for (const { top, candidates } of [sql, ts]) {
        if (!Array.isArray(top) || top.length > 3 || new Set(top.map(h => h.example)).size !== top.length) fail();
        const shown = candidates.filter(h => h.reason === 'shown').sort((a, b) => a.position - b.position);
        if (changed(shown, top) || shown.some((h, j) => h.position !== j + 1 || h.articleId !== top[j].articleId)) fail();
        for (const { articleId, example, part, locale } of candidates) {
          if (typeof articleId !== 'string' || !articleId || !Number.isSafeInteger(example) || example < 0
            || !Number.isSafeInteger(part) || part < 0 || !['ru', 'uz', 'en'].includes(locale)
            || (ids.has(example) && ids.get(example) !== articleId)
            || (examples.has(articleId) && examples.get(articleId) !== example)) fail();
          ids.set(example, articleId);
          examples.set(articleId, example);
        }
      }
      rows[attempt] = { attempt, group, suffix, locale, slot, sql: sql.top, ts: ts.top,
        retained: sql.top.some(a => ts.candidates.some(b => a.example === b.example && a.locale === b.locale)),
        other: present(sql.top, ts.candidates), selected: index.flatMap(list => list.hits.filter(h => h.reason === 'selected')),
        shown: ts.candidates.filter(h => h.reason === 'shown').sort((a, b) => a.position - b.position) };
    }
  }
  result.unstable = result.repeats[0].filter((a, i) => {
    const b = result.repeats[1][i];
    return changed(a.sql, b.sql) || changed(a.ts, b.ts);
  }).map(a => a.attempt);
  return result;
}

// Старые журналы не имеют indexRank. Проверяем источник каждой вернувшейся статьи у кандидата.
function confirmSource(row, hit) {
  const rank = value => Number.isInteger(value) && value > 0 && value <= 20;
  const indexed = row.selected.filter(h => h.articleId === hit.articleId && h.locale === hit.locale);
  const source = hit.indexRank === null
    ? hit.indexPart === null && !indexed.length
    : hit.indexRank === hit.wordRank && hit.indexPart === hit.wordPart
      && indexed.some(h => same(h, hit) && h.position === hit.indexRank);
  if (!source || !rank(hit.wordRank) || !rank(hit.trigramRank) || hit.wordPart !== hit.part)
    throw new Error('Нет подтверждения источника восстановленной статьи, попытка ' + row.attempt);
}

function compare(before, after) {
  const { sql, ts } = after;
  const sqlOnly = !!sql.length && !ts.length;
  const tsOnly = !!ts.length && !sql.length;
  const both = !!sql.length && !!ts.length;
  const baselineOnly = !!before.sql.length && !before.ts.length;
  // У первого вернувшегося примера отмечаем источник слов и подтверждение заголовком.
  const matches = baselineOnly && both ? after.shown.filter(h => before.sql.some(b => b.example === h.example)) : [];
  for (const hit of matches) confirmSource(after, hit);
  const first = matches[0];
  const restored = !!first;
  const exactRestoredIds = matches.filter(h => before.sql.some(b => same(b, h))).length;
  const requiresReview = lostExact(before.sql, sql) || lostExact(before.ts, ts) || (restored && lostExact(before.sql, ts));
  const idMismatch = both && (sql.length !== ts.length || missing(sql, ts) > 0);
  const shared = sql.flatMap(a => ts.filter(b => a.example === b.example).map(b => [a, b]));
  return {
    count: 1, baselineSqlEmpty: +!before.sql.length, baselineTsEmpty: +!before.ts.length, baselineOnly: +baselineOnly,
    absent: +(baselineOnly && !before.other), otherLocale: +(baselineOnly && !before.retained && before.other),
    retained: +(baselineOnly && before.retained), restored: +restored, restoredWithTitle: +(restored && first.trigramRank > 0),
    exactRestored: +(exactRestoredIds > 0), exactRestoredIds, requiresReview: +requiresReview,
    firstRestoredFromIndex: +(restored && first.indexRank > 0 && first.wordRank > 0),
    firstRestoredFromSupplement: +(restored && first.indexRank === null && first.wordRank > 0),
    open: +(baselineOnly && !restored),
    sqlEmpty: +!sql.length, tsEmpty: +!ts.length, sqlOnly: +sqlOnly, tsOnly: +tsOnly,
    newMismatch: +(!baselineOnly && (sqlOnly || tsOnly)),
    lost: +!!((before.sql.length && !sql.length) || (before.ts.length && !ts.length)),
    newlyFilled: +!!(!before.sql.length && !before.ts.length && (sql.length || ts.length)),
    idMismatch: +idMismatch, orderMismatch: +(both && !idMismatch && sql.some((h, i) => h.example !== ts[i].example)),
    localeMismatch: +shared.some(([a, b]) => a.locale !== b.locale),
    partMismatch: +shared.some(([a, b]) => a.locale === b.locale && a.part !== b.part),
    sameTop: +!changed(sql, ts),
    sqlChanged: +changed(before.sql, sql), tsChanged: +changed(before.ts, ts),
    sqlMissingIds: missing(before.sql, sql), tsMissingIds: missing(before.ts, ts),
    replaced: +!!((before.sql.length && sql.length && !present(before.sql, sql))
      || (before.ts.length && ts.length && !present(before.ts, ts))),
  };
}

function add(totals, counts) {
  for (const [key, value] of Object.entries(counts)) totals[key] = (totals[key] ?? 0) + value;
}

const top = hits => hits.map(({ example, locale, part }) => ({ example, locale, part }));
const triples = hits => hits.map(({ example, locale, part }) => [example, locale, part]);
const writeLines = (path, rows) => writeFileSync(path, rows.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' });

// Один вызов на повтор. Слот обозначает контекст клиента в парной серии.
// В исторической выгрузке слота нет, выводить его из номера попытки нельзя.
function groupAttempts(rows) {
  const seen = new Set();
  const groups = new Map();
  const validTop = list => Array.isArray(list) && list.length <= 3 && list.every(hit =>
    Array.isArray(hit) && hit.length === 3 && Number.isSafeInteger(hit[0]) && hit[0] >= 0 &&
    ['ru', 'uz', 'en'].includes(hit[1]) && Number.isSafeInteger(hit[2]) && hit[2] >= 0)
    && new Set(list.map(hit => hit[0])).size === list.length;
  for (const { attempt, group, suffix, locale, slot = null, beforeSql, beforeIndex, sql, index, requiresReview } of rows) {
    if (seen.has(attempt) || !Number.isSafeInteger(attempt) || attempt < 0 || attempt >= 1000 ||
      !Number.isInteger(group) || group < 1 || group > 8 || !Number.isInteger(suffix) || suffix < 0 || suffix > 12 ||
      !['ru', 'uz'].includes(locale) || ![null, 0, 1, 2, 3].includes(slot) || ![0, 1].includes(requiresReview) ||
      ![beforeSql, beforeIndex, sql, index].every(validTop)) throw new Error('Неверная или повторная попытка в сверке');
    seen.add(attempt);
    const item = { group, suffix, locale, slot, beforeSql, beforeIndex, sql, index, requiresReview };
    const key = slot === null ? attempt : JSON.stringify(item);
    if (!groups.has(key)) groups.set(key, { ...item, count: 0, attempts: [] });
    const entry = groups.get(key);
    entry.attempts.push(attempt);
    entry.count++;
  }
  const results = [...groups.values()];
  const totals = entries => ({
    attempts: entries.reduce((n, entry) => n + entry.count, 0),
    queries: new Set(entries.map(entry => [entry.group, entry.suffix, entry.locale].join('/'))).size,
    groups: entries.length,
  });
  return { results, summary: { ...totals(results), unknownAccess: results.filter(entry => entry.slot === null).length,
    priority: totals(results.filter(entry => entry.requiresReview)) } };
}

function report(base, candidate, { out, groups: groupFile, fresh }) {
  const lines = [];
  const grouped = [];
  const repeats = candidate.repeats.map((rows, i) => {
    const repeat = i + 1;
    const all = {}, groups = {}, locales = {};
    const comparisons = [];
    for (const row of rows) {
      const { attempt, group, suffix, locale, slot } = row;
      const before = base.repeats[i][attempt];
      const counts = compare(before, row);
      add(all, counts);
      add(groups[group] ??= {}, counts);
      add(locales[locale] ??= {}, counts);
      comparisons.push({ attempt, group, suffix, locale, slot, requiresReview: counts.requiresReview,
        beforeSql: triples(before.sql), beforeIndex: triples(before.ts), sql: triples(row.sql), index: triples(row.ts) });
      if (out) lines.push(JSON.stringify({ repeat, attempt, group, suffix, locale, slot, ...counts,
        baselineSql: top(before.sql), baselineTs: top(before.ts), sql: top(row.sql), ts: top(row.ts) }));
    }
    const expected = fresh ? 0 : 144;
    if (all.baselineOnly !== expected || all.baselineSqlEmpty !== 375 || all.baselineTsEmpty !== 375 + expected)
      throw new Error('Исходная серия не воспроизводит контрольное число расхождений: ' + expected);
    const { results, summary } = groupAttempts(comparisons);
    if (groupFile) grouped.push(...results.map(entry => ({ repeat, ...entry })));
    const pass = !(all.sqlOnly || all.tsOnly || all.lost || all.newlyFilled || all.open || all.replaced);
    return { repeat, pass, requiresReview: all.requiresReview > 0, all, groups, locales, grouping: summary };
  });
  if (out) writeFileSync(out, lines.join('\n') + '\n', { flag: 'wx' });
  if (groupFile) writeLines(groupFile, grouped);
  const pass = !base.unstable.length && !candidate.unstable.length && repeats.every(r => r.pass);
  return { pass, requiresReview: repeats.some(r => r.requiresReview), baseline: { build: base.build, snapshot: base.snapshot }, candidate: {
    build: candidate.build, snapshot: candidate.snapshot }, unstableBaseline: base.unstable, unstableCandidate: candidate.unstable, repeats };
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    out: { type: 'string' }, groups: { type: 'string' }, fresh: { type: 'boolean' }, alternatives: { type: 'string' },
  } });
  if (values.alternatives) {
    if (positionals.length || values.out || values.fresh) throw new Error('Для --alternatives допустим только --groups');
    const rows = readFileSync(values.alternatives, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    const { results, summary } = groupAttempts(rows);
    if (values.groups) writeLines(values.groups, results);
    console.log(JSON.stringify(summary));
  } else {
    if (positionals.length !== 2) throw new Error('Укажите исходный каталог и каталог кандидата');
    const summary = report(readSeries(positionals[0]), readSeries(positionals[1]), values);
    console.log(JSON.stringify(summary));
    if (!summary.pass) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
