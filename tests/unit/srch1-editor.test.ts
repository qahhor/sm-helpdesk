import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { editorCorpus, editorSheet, validateSheet } from '../../scripts/load/srch1-editor.mjs';

const rows = readFileSync('docs/plans/SRCH1-alternatives.jsonl', 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
test('слепой лист сохраняет все попытки и приоритет без указания поставщика или места', () => {
  const sheet = editorSheet(rows);
  expect(sheet).toHaveLength(114);
  expect(sheet.filter(r => r.priority)).toHaveLength(34);
  expect(sheet.flatMap(r => r.attempts).sort((a, b) => a - b)).toEqual(rows.map(r => r.attempt).sort((a, b) => a - b));
  expect(sheet.flatMap(r => r.attempts)).toHaveLength(549);
  expect(sheet[0]!.query).toContain('закрыт период');
  expect(JSON.stringify(sheet)).not.toMatch(/"(?:sql|index|beforeSql|beforeIndex|rank|provider|position|slot)":/);
  const alternate = rows.map(r => ({ ...r, sql: r.index, index: r.sql, beforeSql: r.beforeIndex, beforeIndex: r.beforeSql }));
  expect(editorSheet(alternate.reverse())).toEqual(sheet);
});

test('попытки с отличиями в правах или наборе ответов не склеиваются', () => {
  const first = rows.find(r => r.attempt === 0)!;
  const other = { ...first, attempt: 312 };
  expect(editorSheet([first, other])).toHaveLength(1);
  expect(editorSheet([{ ...first, slot: 0 }, { ...other, slot: 1 }])).toHaveLength(2);
  expect(editorSheet([first, { ...other, sql: [] }])).toHaveLength(2);
  for (const bad of [first, { ...other, group: 2 }, { ...other, sql: [[-1, 'ru', 0]] }, { ...other, index: [[9, 'uz', 0]] }]) {
    expect(() => editorSheet([first, bad])).toThrow();
  }
});

test('разметка требует все карточки, явные отрицания и допустимое первое решение', () => {
  const original = editorSheet(rows);
  const initial = original[0]!;
  const { ref, locale, part } = initial.candidates[0]!;
  const answer = { ref, locale, part };
  const marked = original.map(card => ({ ...card, acceptable: [], preferred: null, noSolution: true }));
  const yes = { ...initial, acceptable: [answer], preferred: answer, noSolution: false };
  const rest = marked.slice(1);
  expect(validateSheet(original, [yes, ...rest].reverse())).toEqual({ positives: 1, negatives: 113, attempts: 549 });
  const missing = { ref: '525', locale: 'uz', part: 0 };
  expect(initial.candidates.some(c => c.ref === missing.ref && c.locale === missing.locale)).toBe(false);
  expect(editorCorpus()).toHaveLength(2700);
  expect(validateSheet(original, [{ ...yes, acceptable: [missing], preferred: missing }, ...rest]).positives).toBe(1);
  for (const bad of [original, rest, [yes, yes, ...rest], ...[
    { query: 'замена' }, { noSolution: true }, { preferred: null }, { preferred: { ...answer, part: 1 } },
    { acceptable: [answer, answer] }, { acceptable: [answer, { ...answer, ref: '9' }] },
  ].map(change => [{ ...yes, ...change }, ...rest])]) {
    expect(() => validateSheet(original, bad)).toThrow();
  }
});
