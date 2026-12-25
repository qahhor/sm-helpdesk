import { expect, test } from 'vitest';
import { formatDecimal, formatFileSize, formatPercent } from '@/i18n/format';

// Доли, дробные числа и размеры файлов одной записью на всех экранах (HDC2, У2). Неразрывный пробел ICU сводится к
// обычному, чтобы ожидание читалось.
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

test('доля процентом: знаков после запятой не больше заданного', () => {
  expect(plain(formatPercent(0.125, 'ru'))).toBe('12,5 %');
  expect(plain(formatPercent(0.125, 'en'))).toBe('12.5%');
  expect(plain(formatPercent(0.5, 'ru', 1))).toBe('50 %');
  expect(plain(formatPercent(0.126, 'en', 0))).toBe('13%');
});

test('узбекский: знак процента по правилам языка, как у format.number, разряды и запятая как в русском', () => {
  expect(plain(formatPercent(0.125, 'uz'))).toBe('12,5%');
  expect(formatDecimal(1234.5, 'uz', { min: 2, max: 2 })).toBe(formatDecimal(1234.5, 'ru', { min: 2, max: 2 }));
});

test('дробное число: наименьшее и наибольшее число знаков', () => {
  expect(plain(formatDecimal(1234567.891, 'ru', { min: 2, max: 2 }))).toBe('1 234 567,89');
  expect(formatDecimal(3, 'en', { min: 1, max: 1 })).toBe('3.0');
  expect(formatDecimal(0.12345, 'en', { max: 4 })).toBe('0.1235');
});

test('размер файла: байты, килобайты, мегабайты на языке страницы', () => {
  expect(plain(formatFileSize(512, 'en'))).toBe('512 byte');
  expect(plain(formatFileSize(1536, 'en'))).toBe('1.5 kB');
  expect(plain(formatFileSize(5 * 1024 * 1024, 'en'))).toBe('5 MB');
  expect(plain(formatFileSize(1536, 'ru'))).toBe('1,5 кБ');
  expect(plain(formatFileSize(512, 'uz'))).toBe('512 bayt');
  expect(plain(formatFileSize(5 * 1024 * 1024, 'ru'))).toBe('5 МБ');
});
