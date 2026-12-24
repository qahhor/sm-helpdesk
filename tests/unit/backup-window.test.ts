import { expect, test } from 'vitest';
import { checkWindow } from '../../scripts/ops/backup-window.mjs';

const day = 86_400_000;
const now = Date.parse('2026-12-23T10:00:00Z');
const segment = (n: number) => '00000001' + Math.floor(n / 256).toString(16).padStart(8, '0').toUpperCase()
  + (n % 256).toString(16).padStart(8, '0').toUpperCase();
const bases = Array.from({ length: 10 }, (_, i) => {
  const time = new Date(now - (2 + i * 7) * day).toISOString();
  const name = 'base-' + time.slice(0, 19).replace(/[-:]/g, '') + 'Z.tar.age';
  return { name, completedAt: time, firstSegment: segment(257 - i), endSegment: segment(258 - i) };
});
const stored = bases.map(row => row.name);
const segments = Array.from({ length: 13 }, (_, i) => segment(248 + i) + '.age');
const state = { bases, lastSegment: segment(260), segmentMiB: 16 };

test('восемь недель и непрерывный WAL от базы перед окном, в том числе смена группы', () => {
  const result = checkWindow(state, stored, segments, now);
  expect(result.ok).toBe(true);
  expect(result.keep).toHaveLength(8);
  expect(result.anchor).toBe(bases[2]!.name);
  expect(result.firstSegment).toBe(segment(255));
  expect(result.baseRanges).toHaveLength(8);
  expect(result.baseRanges.at(-1)).toEqual({ name: bases[7]!.name, firstSegment: segment(250), endSegment: segment(251) });
});

test('пропуск недели защищает предыдущую цепочку, повтор за одну неделю не закрывает пропуск', () => {
  const remaining = stored.filter(name => name !== bases[2]!.name);
  const result = checkWindow({ ...state, bases: [...bases, bases[0]] }, remaining, segments, now);
  expect(result.ok).toBe(false);
  expect(result.anchor).toBe(bases[3]!.name);
  expect(result.keep).toContain(bases[8]!.name);
  expect(result.protectAll).toBe(true);
});

test('внутренний пропуск, неподходящая история, устаревшая база и неполное окно запрещают очистку', () => {
  const broken = segments.filter(name => name !== segment(257) + '.age');
  for (const result of [
    checkWindow(state, stored, broken, now),
    checkWindow({ ...state, lastSegment: '000000020000000100000003' }, stored, segments, now),
    checkWindow(state, stored.slice(2), segments, now),
    checkWindow(state, stored.slice(0, 2), segments, now),
  ]) {
    expect(result.ok).toBe(false);
    expect(result.protectAll).toBe(true);
  }
});

test('WAL только от 14-дневного якоря не защищает старшие недельные копии без собственного журнала', () => {
  const recent = segments.filter(name => name >= segment(255));
  const result = checkWindow(state, stored, recent, now);
  expect(result.ok).toBe(false);
  expect(result.protectAll).toBe(true);
});


test('отдельная старая база требует все свои сегменты до конца копирования, включая последний', () => {
  const first = segment(230);
  const end = segment(232);
  const old = bases.map((row, index) => index === 7 ? { ...row, firstSegment: first, endSegment: end } : row);
  const required = [230, 231, 232].map(n => segment(n) + '.age');
  const input = { ...state, bases: old };
  expect(checkWindow(input, stored, [...required, ...segments], now).ok).toBe(true);
  for (const missing of required) {
    expect(checkWindow(input, stored, [...required.filter(n => n !== missing), ...segments], now).protectAll).toBe(true);
  }
  for (const endSegment of [segment(229), segment(261), '000000020000000000000001']) {
    const changed = old.map((row, index) => index === 7 ? { ...row, endSegment } : row);
    expect(checkWindow({ ...state, bases: changed }, stored, segments, now).protectAll).toBe(true);
  }
});
