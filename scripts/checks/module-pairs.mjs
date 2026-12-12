// Список разрешённых пар зависимостей модулей (разбор модуля hda, план MR3, правило границ модулей; решение 0360).
// Слои hdc, hdn, hdr, hdu, hdt, hdw и hdh держит линтер (eslint.config.mjs, решение 0039). У hda, hdk, hdi и hdp слоёв
// нет, и модули берут api друг у друга в обе стороны. Развязка существующих пар отдельной работой, здесь только запрет
// новых: пара "модуль берёт api другого модуля" (импорт @/modules/<другой>/api, в том числе только типов) должна быть в
// scripts/checks/module-pairs.json. Пара из списка без единого импорта тоже нарушение: список не стареет.
// Константы pref не считаются, как и в слоях линтера.

const FILE = /^src\/modules\/([a-z0-9]+)\/.+\.tsx?$/;
const IMPORT = /(?:^|\n)\s*(?:import|export)\b[^'"]*?\bfrom\s+['"]@\/modules\/([a-z0-9]+)\/api(?:\/[^'"]*)?['"]|(?:^|\n)\s*import\s+['"]@\/modules\/([a-z0-9]+)\/api(?:\/[^'"]*)?['"]/g;
export const PAIRS_FILE = 'scripts/checks/module-pairs.json';

/** @param {string} path */
export const isModuleFile = (path) => FILE.test(path) && !path.endsWith('.d.ts');

/**
 * Пары "модуль>модуль" и первое место, где пара встретилась.
 * @param {{ path: string; text: string }[]} files
 * @returns {Map<string, { path: string; line: number }>}
 */
export function modulePairs(files) {
  /** @type {Map<string, { path: string; line: number }>} */
  const pairs = new Map();
  for (const { path, text } of files) {
    const own = FILE.exec(path)?.[1];
    if (!own) continue;
    for (const match of text.matchAll(IMPORT)) {
      const other = match[1] ?? match[2];
      if (!other || other === own) continue;
      const key = `${own}>${other}`;
      if (pairs.has(key)) continue;
      const start = match.index + match[0].search(/\S/);
      pairs.set(key, { path, line: text.slice(0, start).split('\n').length });
    }
  }
  return pairs;
}

/**
 * @param {{ path: string; text: string }[]} files
 * @param {readonly string[]} allowed пары из списка
 * @returns {{ path: string; line: number; rule: string }[]}
 */
export function modulePairViolations(files, allowed) {
  const pairs = modulePairs(files);
  const list = new Set(allowed);
  /** @type {{ path: string; line: number; rule: string }[]} */
  const violations = [];
  for (const [pair, at] of pairs) if (!list.has(pair)) violations.push({ ...at, rule: `module-pair: новая зависимость ${pair}, добавьте её в ${PAIRS_FILE} с решением` });
  for (const pair of list) if (!pairs.has(pair)) violations.push({ path: PAIRS_FILE, line: 1, rule: `module-pair: пара ${pair} не используется, уберите её из списка` });
  return violations;
}
