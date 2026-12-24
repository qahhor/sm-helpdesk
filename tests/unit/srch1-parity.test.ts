import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import type { Locale } from '@/i18n/locales';
import { attemptKey } from '../perf/suggest-pairs';

// Разные базы, разные идентификаторы и порядок завершений. Номера примеров общие.
function sample(attempt: number, repeat: number, candidate: boolean) {
  const key = attemptKey(attempt);
  const snapshot = (candidate ? 'b' : 'a').repeat(16);
  // Язык найденной статьи может отличаться от языка запроса.
  const top = [0, 1].map((example): { articleId: string; example: number; locale: Locale; part: number; number: number } => ({
    articleId: snapshot + example, example, locale: key.locale, part: 0, number: candidate ? example + 4 : example + 1,
  }));
  const sql = attempt < 625 ? top : [];
  const ts = candidate || attempt >= 144 ? structuredClone(sql) : [];
  const path = (items: typeof top) => ({
    top: items, candidates: items.map((hit, i) => ({
      ...hit, position: i + 1, reason: 'shown', trigramRank: i + 1, wordRank: i + 1,
      indexRank: attempt < 134 ? null : i + 1, indexPart: attempt < 134 ? null : hit.part, wordPart: hit.part,
    })),
  });
  return {
    ...key, build: snapshot, snapshot, repeat, counts: { dropped: 0, missingParts: 0 },
    index: [{ source: 'direct', hits: attempt < 134 ? [] :
      ts.map((hit, i) => ({ ...hit, position: i + 1, reason: 'selected' })) }], sql: path(sql), ts: path(ts),
  };
}

type Row = ReturnType<typeof sample>;
function run(change?: (rows: Row[]) => void, fresh = false) {
  const root = mkdtempSync(join(tmpdir(), 'srch1-parity-'));
  try {
    const dirs = ['base', 'new'].map(name => join(root, name));
    for (const dir of dirs) {
      mkdirSync(dir);
      for (const repeat of [1, 2]) {
        const rows = Array.from({ length: 1000 }, (_, i) => sample(i, repeat, fresh || dir === dirs[1]));
        if (dir === dirs[1]) change?.(rows);
        const lines = (repeat === 2 ? rows.reverse() : rows).map(row => JSON.stringify(row));
        writeFileSync(join(dir, 'pairs-test-' + repeat + '.jsonl.gz'), gzipSync(lines.join('\n') + '\n'));
      }
    }
    const out = join(root, 'findings.jsonl');
    const groups = join(root, 'groups.jsonl');
    const result = spawnSync(process.execPath, ['scripts/load/srch1-parity.mjs', ...dirs, '--out', out,
      '--groups', groups, ...(fresh ? ['--fresh'] : [])], { encoding: 'utf8' });
    const findings = () => readFileSync(out, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    return { status: result.status, error: result.stderr, summary: result.stdout && JSON.parse(result.stdout),
      rows: result.stdout ? findings() : [], groups: result.stdout ? readGroups(groups) : [] };
  } finally {
    rmSync(root, { recursive: true });
  }
}

function readGroups(file: string) {
  return readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line) as {
    repeat?: number; attempts: number[]; count: number; slot: number | null;
  });
}

test('после исправления 144 пропусков сверяются два снимка с 375 общими пустыми ответами', () => {
  const result = run(rows => {
    for (const item of [rows[312]!.ts.top[0]!, rows[312]!.ts.candidates[0]!]) item.locale = 'en';
  }, true);
  expect(result.status, result.error).toBe(0);
  expect(result.summary.repeats[0].all).toMatchObject({ baselineOnly: 0, baselineSqlEmpty: 375, baselineTsEmpty: 375,
    sqlOnly: 0, tsOnly: 0, requiresReview: 1, localeMismatch: 1 });
  for (const repeat of [1, 2]) {
    const groups = result.groups.filter(g => g.repeat === repeat);
    expect(groups.flatMap(g => g.attempts).sort((a, b) => a - b)).toEqual(Array.from({ length: 1000 }, (_, i) => i));
    expect(groups.find(g => g.attempts.includes(0))).toMatchObject({ slot: 0, count: 2, attempts: [0, 624] });
    expect(groups.find(g => g.attempts.includes(312))).toMatchObject({ count: 1, attempts: [312] });
  }
});

test('в свежей серии новые пропуски проваливают проверку', () => {
  const result = run(rows => { rows[144]!.ts = rows[700]!.ts; }, true);
  expect(result.status, result.error).toBe(1);
  expect(result.summary.repeats[1].all.sqlOnly).toBe(1);
});

test('исходные расхождения без контекста доступа не склеиваются по одному тексту', () => {
  const result = spawnSync(process.execPath, ['scripts/load/srch1-parity.mjs', '--alternatives',
    'docs/plans/SRCH1-alternatives.jsonl'], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    attempts: 549, queries: 114, groups: 549, unknownAccess: 549,
    priority: { attempts: 163, queries: 34, groups: 163 },
  });
});

test('ключ учитывает контекст, шаблон, суффикс, язык и все четыре упорядоченные выдачи', () => {
  const root = mkdtempSync(join(tmpdir(), 'srch1-alternatives-'));
  try {
    const input = join(root, 'input.jsonl');
    const output = join(root, 'groups.jsonl');
    const first = [[4, 'ru', 0], [5, 'ru', 1]];
    const row = { group: 1, suffix: 3, locale: 'ru', slot: 0, beforeSql: first, beforeIndex: first,
      sql: first, index: [[4, 'ru', 0]], requiresReview: 1 };
    const rows = [{}, {}, { slot: 1 }, { group: 2 }, { suffix: 5 }, { locale: 'uz' },
      { beforeSql: first.toReversed() }, { beforeIndex: [[4, 'ru', 0], [5, 'en', 1]] },
      { sql: [[4, 'ru', 0], [5, 'ru', 2]] }, { index: [] }, { slot: undefined }, { slot: undefined }];
    writeFileSync(input, rows.map((r, attempt) => JSON.stringify({ ...row, attempt, ...r })).join('\n'));
    const result = spawnSync(process.execPath, ['scripts/load/srch1-parity.mjs', '--alternatives', input,
      '--groups', output], { encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    const groups = readGroups(output);
    expect(groups).toHaveLength(rows.length - 1);
    expect(groups[0]).toMatchObject({ ...row, count: 2, attempts: [0, 1] });
    expect(groups.slice(-2)).toMatchObject([{ slot: null, attempts: [10] }, { slot: null, attempts: [11] }]);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('два независимых повтора сопоставляются по номеру примера, а не по UUID и порядку строк', () => {
  const result = run();
  expect(result.status, result.error).toBe(0);
  expect(result.summary.requiresReview).toBe(false);
  expect(result.summary.repeats).toHaveLength(2);
  for (const row of result.summary.repeats) {
    expect(row.all).toMatchObject({ count: 1000, baselineOnly: 144, restored: 144, sqlOnly: 0, tsOnly: 0, lost: 0,
      restoredWithTitle: 144, firstRestoredFromIndex: 10, firstRestoredFromSupplement: 134,
      exactRestored: 144, exactRestoredIds: 288, requiresReview: 0 });
    expect(row.locales.uz.count).toBe(334);
    expect(row.groups[8].count).toBe(125);
  }
  expect(result.rows).toHaveLength(2000);
  expect(result.rows[1000]).toMatchObject({ ...attemptKey(0), repeat: 2, restored: 1 });
  expect(JSON.stringify(result.rows)).not.toMatch(/articleId|aaaaaaaaaaaaaaaa/);
});

test('частичная потеря, другой перевод или часть видны редактору даже при двух непустых ответах', () => {
  const result = run(rows => {
    const translated = rows[12]!.ts;
    for (const hit of [...translated.top, ...translated.candidates]) hit.locale = 'ru';
    const changed = rows[13]!.ts;
    changed.top[0]!.part = changed.candidates[0]!.part = changed.candidates[0]!.wordPart = 2;
    for (const path of [rows[14]!.ts, rows[150]!.ts, rows[160]!.sql]) {
      path.top.pop();
      path.candidates.pop();
    }
  });
  expect(result.status, result.error).toBe(0);
  expect(result.summary.requiresReview).toBe(true);
  expect(result.summary.repeats[0].all).toMatchObject({
    requiresReview: 5, exactRestored: 143, exactRestoredIds: 284, sqlMissingIds: 1, tsMissingIds: 1,
  });
});

test('непустой ответ с полностью другими статьями не засчитывается за восстановленный', () => {
  const result = run(rows => {
    const ts = rows[1]!.ts;
    for (const item of [...ts.top, ...ts.candidates]) {
      item.example += 10;
      item.articleId += 'new';
    }
  });
  expect(result.status, result.error).toBe(1);
  expect(result.summary.repeats[0].all).toMatchObject({ sqlOnly: 0, tsOnly: 0, restored: 143, open: 1 });
});

test('встречные пропуски, удаление обоих ответов и заполнение обоих пропусков не проходят', () => {
  const result = run(rows => {
    rows[0]!.ts = rows[700]!.ts;
    rows[145]!.sql = rows[700]!.sql;
    rows[146]!.sql = rows[146]!.ts = rows[700]!.sql;
    rows[800]!.sql = rows[800]!.ts = rows[2]!.ts;
  });
  expect(result.status, result.error).toBe(1);
  expect(result.summary.repeats[1].all).toMatchObject({ sqlOnly: 1, tsOnly: 1, newMismatch: 1,
    lost: 2, newlyFilled: 1, restored: 143 });
});

test('различаются замена статьи, перестановка, другой перевод, часть и нестабильный повтор', () => {
  const result = run(rows => {
    const id = rows[10]!.ts;
    for (const item of [id.top[0]!, id.candidates[0]!]) Object.assign(item, { articleId: 'other', example: 17 });
    const order = rows[11]!.ts;
    order.top.reverse();
    order.candidates.forEach(hit => { hit.position = 3 - hit.position; });
    for (const hit of [rows[12]!.ts.top[0]!, rows[12]!.ts.candidates[0]!]) hit.locale = 'ru';
    if (rows[13]!.repeat === 2) {
      const changed = rows[13]!.ts;
      changed.top[0]!.part = changed.candidates[0]!.part = changed.candidates[0]!.wordPart = 2;
    }
  });
  expect(result.status, result.error).toBe(1);
  expect(result.summary.repeats[1].all).toMatchObject({ idMismatch: 1, orderMismatch: 1, localeMismatch: 1, partMismatch: 1 });
  expect(result.summary.unstableCandidate).toEqual([13]);
});

test.each([
  (rows: Row[]) => { rows[1] = rows[0]!; },
  (rows: Row[]) => { rows[1]!.suffix++; },
  (rows: Row[]) => { rows[1]!.snapshot = rows[1]!.snapshot.replace('b', 'c'); },
  (rows: Row[]) => { rows[1]!.index = []; },
  (rows: Row[]) => { rows[1]!.ts.top[0]!.part = -1; },
  (rows: Row[]) => { Reflect.deleteProperty(rows[1]!.ts.candidates[1]!, 'indexRank'); },
  (rows: Row[]) => { rows[1]!.ts.candidates[0]!.trigramRank = 0; },
  (rows: Row[]) => { rows[1]!.ts.candidates[0]!.wordRank = 0; },
  (rows: Row[]) => { rows[134]!.index[0]!.hits.pop(); },
  (rows: Row[]) => { rows[134]!.index[0]!.hits[0]!.part++; },
  (rows: Row[]) => { rows[134]!.index[0]!.hits[0]!.reason = 'otherPart'; },
  (rows: Row[]) => { rows[134]!.ts.candidates[0]!.indexRank = null; rows[134]!.ts.candidates[0]!.indexPart = null; },
])('подмена попытки, снимка либо неполный журнал отклоняются, случай %#', change => {
  const result = run(change);
  expect(result.status, result.error).toBe(2);
  expect(result.rows).toHaveLength(0);
});
