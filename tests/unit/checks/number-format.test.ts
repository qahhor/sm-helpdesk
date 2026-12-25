import { expect, test } from 'vitest';
import { findNumberFormatViolations } from '../../../scripts/checks/number-format.mjs';

// Числа в тексте для человека пишет только src/i18n/format.ts (HDC2, У2; лист требований к экрану, строка 10).
const screen = 'src/app/[locale]/(agent)/agent/metrics/_view/Evaluation.tsx';

test.each([
  "const pct = new Intl.NumberFormat(locale, { style: 'percent' });",
  'return Intl.NumberFormat(locale).format(n);',
  "const Format = Intl['NumberFormat'];",
  'const { NumberFormat } = Intl;',
])('находит %s', (text) => {
  expect(findNumberFormatViolations(screen, text)).toEqual([{ line: 1, rule: 'number-format' }]);
});

test('общие функции, комментарии и машинная запись проходят', () => {
  for (const text of ['formatPercent(share, locale)', '// new Intl.NumberFormat(locale)', ' * Intl.NumberFormat', 'n.toFixed(2)'])
    expect(findNumberFormatViolations(screen, text), text).toEqual([]);
});

test('дом форматов и файлы вне src не проверяются', () => {
  const text = "new Intl.NumberFormat('ru-RU').format(n)";
  expect(findNumberFormatViolations('src/i18n/format.ts', text)).toEqual([]);
  expect(findNumberFormatViolations('scripts/x.mjs', text)).toEqual([]);
});
