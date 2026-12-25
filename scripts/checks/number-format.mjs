// Проверка number-format (HDC2, У2; лист требований к экрану, строка 10): число в текст для человека превращает только
// src/i18n/format.ts (formatNumber, formatDecimal, formatPercent, formatFileSize) или format.number из next-intl.
// Прямой Intl.NumberFormat в остальном коде src запрещён: так доли и суммы на соседних экранах писались по-разному.

export const NUMBER_HOME = 'src/i18n/format.ts';

const RULE = 'number-format';
const PATTERNS = [
  /\bIntl\s*\??\.\s*NumberFormat\b/,
  /\bIntl\s*(?:\?\.)?\s*\[\s*['"`]NumberFormat/,
  // const { NumberFormat } = Intl: дальше форматтер вызывается без Intl.
  /\{[^{}]*\bNumberFormat\b[^{}]*\}\s*=\s*(?:globalThis\s*\.\s*)?Intl\b/,
];

/**
 * @param {string} path путь от корня репозитория
 * @param {string} text
 * @returns {{ line: number; rule: string }[]}
 */
export function findNumberFormatViolations(path, text) {
  if (!/^src\/.*\.(?:ts|tsx|mts|js|jsx|mjs)$/.test(path) || path === NUMBER_HOME) return [];
  /** @type {{ line: number; rule: string }[]} */
  const found = [];
  text.split('\n').forEach((line, i) => {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
    const code = line.replace(/\/\*.*?\*\//g, '').replace(/\/\/.*$/, '');
    if (PATTERNS.some((p) => p.test(code))) found.push({ line: i + 1, rule: RULE });
  });
  return found;
}
