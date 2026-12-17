import { expect, test } from 'vitest';
import { constraintOf, isUniqueViolation } from '@/lib/db-error';

// HDA2, К11 (решение 0568): один разбор ошибок базы вместо копий в модулях. Драйвер кладёт ошибку базы в cause.

test('нарушение уникальности: своё и в cause, с именем ограничения и без', () => {
  const own = Object.assign(new Error('x'), { code: '23505', constraint: 'hda_u1' });
  const wrapped = Object.assign(new Error('обёртка'), { cause: own });
  expect(isUniqueViolation(own)).toBe(true);
  expect(isUniqueViolation(wrapped)).toBe(true);
  expect(isUniqueViolation(wrapped, 'hda_u1')).toBe(true);
  expect(isUniqueViolation(wrapped, 'hda_u2')).toBe(false);
  expect(isUniqueViolation(Object.assign(new Error('x'), { code: '23503' }))).toBe(false);
  expect(isUniqueViolation(null)).toBe(false);
  expect(isUniqueViolation('строка')).toBe(false);
});

test('имя ограничения: своё, из cause, нет', () => {
  expect(constraintOf(Object.assign(new Error('x'), { constraint: 'c1' }))).toBe('c1');
  expect(constraintOf(Object.assign(new Error('x'), { cause: { constraint: 'c2' } }))).toBe('c2');
  expect(constraintOf(new Error('x'))).toBeUndefined();
  expect(constraintOf(undefined)).toBeUndefined();
});
