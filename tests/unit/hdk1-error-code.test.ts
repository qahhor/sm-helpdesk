import { expect, test } from 'vitest';
import { errorCodeOf } from '@/modules/hdk/error';

// HDK1 К3 (решение 0513): вспомогательные сбои пишутся событием с кодом ошибки, без её текста.
test('errorCodeOf: код ошибки, код причины или unexpected, текст не попадает', () => {
  expect(errorCodeOf(Object.assign(new Error('секрет'), { code: '23505' }))).toBe('23505');
  expect(errorCodeOf(new Error('обёртка', { cause: { code: '40001' } }))).toBe('40001');
  expect(errorCodeOf(new Error('секрет'))).toBe('unexpected');
  expect(errorCodeOf('строка')).toBe('unexpected');
});
