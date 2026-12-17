import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { pgCodeOf } from '@/db/pg-error';
import { HdkError, mapDbError, parseOrThrow } from '@/modules/hdk/error';

// План HDK2, К14 и К15: одна таблица "ошибка базы в код модуля" на весь hdk, код виден и внутри cause точки сохранения.

const pg = (code: string) => Object.assign(new Error('текст базы со значениями'), { code });
const wrapped = (inner: unknown, depth = 1): unknown => (depth === 0 ? inner : Object.assign(new Error('Failed query'), { cause: wrapped(inner, depth - 1) }));
const codeOf = (fn: () => never): string | undefined => {
  try {
    fn();
  } catch (error) {
    return error instanceof HdkError ? error.code : 'raw';
  }
  return undefined;
};

describe('pgCodeOf', () => {
  test('код у самой ошибки и в cause до трёх слоёв', () => {
    expect(pgCodeOf(pg('42501'))).toBe('42501');
    expect(pgCodeOf(wrapped(pg('23505')))).toBe('23505');
    expect(pgCodeOf(wrapped(pg('23505'), 3))).toBe('23505');
    expect(pgCodeOf(wrapped(pg('23505'), 5))).toBeUndefined();
  });
  test('не ошибка базы: undefined', () => {
    expect(pgCodeOf(new Error('x'))).toBeUndefined();
    expect(pgCodeOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBeUndefined();
    expect(pgCodeOf(null)).toBeUndefined();
    expect(pgCodeOf('42501')).toBeUndefined();
  });
});

describe('mapDbError', () => {
  test.each([
    ['42501', 'forbidden'],
    ['23505', 'conflict'],
    ['55P03', 'conflict'],
    ['23514', 'invalid_input'],
    ['23503', 'invalid_input'],
    ['22P02', 'invalid_input'],
    ['22001', 'invalid_input'],
  ])('%s даёт %s и в cause', (code, expected) => {
    expect(codeOf(() => mapDbError(pg(code)))).toBe(expected);
    expect(codeOf(() => mapDbError(wrapped(pg(code), 2)))).toBe(expected);
  });
  test('overrides меняет ответ на код; ошибка модуля и прочие уходят как есть', () => {
    expect(codeOf(() => mapDbError(pg('23514'), { '23514': 'conflict' }))).toBe('conflict');
    expect(codeOf(() => mapDbError(new HdkError('not_found')))).toBe('not_found');
    expect(codeOf(() => mapDbError(pg('40P01')))).toBe('raw');
    expect(codeOf(() => mapDbError(new Error('x')))).toBe('raw');
  });
});

test('parseOrThrow: данные схемы или invalid_input без текста Zod', () => {
  const schema = z.strictObject({ n: z.int() });
  expect(parseOrThrow(schema, { n: 1 })).toEqual({ n: 1 });
  expect(codeOf(() => parseOrThrow(schema, { n: 'x' }) as never)).toBe('invalid_input');
});
