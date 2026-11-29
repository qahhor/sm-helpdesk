import { expect, test } from 'vitest';
import { PRODUCT_VERSION_PATTERN, SUMMARY_MAX } from '@/modules/hdk/pref';
import { countSentences, summaryIssue } from '@/modules/hdk/summary';

// Поле "коротко" (веха K1, задача 2; KB-61): ответ в одном-двух предложениях, до 300 знаков. Версия Smartup вида 5.12
// или 5.12.3 (KB-02).

test('summary of three sentences is refused, two pass', () => {
  expect(summaryIssue('Остаток пересчитывается ночью. Обновите страницу утром.')).toBeNull();
  expect(summaryIssue('Остаток пересчитывается ночью. Обновите страницу утром. Или позвоните нам!')).toBe('sentences');
  expect(summaryIssue('Один ответ без точки')).toBeNull();
  expect(summaryIssue('')).toBeNull();
});

test('abbreviations and numbers do not split a sentence', () => {
  // После точки строчная буква или цифра: это не новое предложение.
  expect(countSentences('Откройте Склад, т.е. раздел 5.12. Нажмите «Пересчитать».')).toBe(2);
  expect(countSentences('Версия 5.12.3 исправляет пересчёт.')).toBe(1);
  expect(countSentences('Что делать? Обновите страницу! Готово.')).toBe(3);
});

test('summary over the limit is refused', () => {
  expect(summaryIssue('а'.repeat(SUMMARY_MAX))).toBeNull();
  expect(summaryIssue('а'.repeat(SUMMARY_MAX + 1))).toBe('length');
});

test('product version is 5.12 or 5.12.3', () => {
  for (const ok of ['5.12', '5.12.3', '10.0']) expect(PRODUCT_VERSION_PATTERN.test(ok)).toBe(true);
  for (const bad of ['5', '5.12.3.4', 'v5.12', '5,12', ' 5.12', '5.12 ']) expect(PRODUCT_VERSION_PATTERN.test(bad)).toBe(false);
});
