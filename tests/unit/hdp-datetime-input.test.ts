import { expect, test } from 'vitest';
import { fromSupportInput, toSupportInput } from '@/app/[locale]/datetime-input';

// План HDP1, часть А, К2: поле даты и времени объявлений и сбоя одним помощником, по поясу поддержки (Ташкент).

test('момент показывается в поле временем Ташкента, пусто для null', () => {
  expect(toSupportInput(new Date('2026-12-15T19:30:00Z'))).toBe('2026-12-16T00:30');
  expect(toSupportInput(null)).toBe('');
});

test('значение поля читается временем Ташкента; пустое даёт null, чужой вид проходит как есть', () => {
  expect(fromSupportInput('2026-12-16T00:30')).toBe('2026-12-16T00:30:00+05:00');
  expect(new Date(fromSupportInput('2026-12-16T00:30')!).toISOString()).toBe('2026-12-15T19:30:00.000Z');
  expect(fromSupportInput('')).toBeNull();
  expect(fromSupportInput('2026-12-16T00:30:00Z')).toBe('2026-12-16T00:30:00Z');
});
