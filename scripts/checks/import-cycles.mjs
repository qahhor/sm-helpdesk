// Циклы импорта между файлами модулей src/modules (разбор модуля hdk, план MR2, пункт Л; решение 0330). Цикл файлов
// ломает слои: порядок загрузки зависит от того, кто первым взял файл, а правка одного тянет другой. Импорты только
// типов (import type, export type) и динамический import() циклом не считаются: во время работы они не исполняются.
//
// Каждый цикл печатается одной строкой по его первому файлу: путь, затем цепочка файлов цикла.

import { existsSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const SCOPE = /^src\/modules\/.+\.tsx?$/;
const EDGE = /^\s*(?:import|export)\s+(?!type\b)(?:([^'"]*?)\s+from\s+)?['"]([^'"]+)['"]/gm;

/** @param {string} path */
export const isCycleChecked = (path) => SCOPE.test(path) && !path.endsWith('.d.ts');

/**
 * Файлы, которые берёт файл: относительные пути и пути через @/, с исполняемым кодом. Пакеты и import type не входят.
 * @param {string} path путь файла от корня репозитория
 * @param {string} text текст файла
 * @param {(candidate: string) => boolean} exists есть ли файл (путь от корня)
 * @returns {string[]}
 */
export function runtimeImports(path, text, exists) {
  /** @type {string[]} */
  const found = [];
  for (const match of text.matchAll(EDGE)) {
    const clause = (match[1] ?? '').trim();
    const spec = match[2];
    // import { type A, type B } from и export { type A } from: только типы, во время работы файл не берётся.
    const named = /^\{([^}]*)\}$/.exec(clause);
    if (named && named[1].split(',').every((name) => !name.trim() || /^type\s/.test(name.trim()))) continue;
    let base;
    if (spec.startsWith('@/')) base = `src/${spec.slice(2)}`;
    else if (spec.startsWith('.')) base = normalize(join(dirname(path), spec)).replaceAll('\\', '/');
    else continue;
    const target = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base].find((candidate) => SCOPE.test(candidate) && exists(candidate));
    if (target) found.push(target);
  }
  return found;
}

/**
 * Циклы графа: сильно связные компоненты больше одного файла (и файл, берущий сам себя).
 * @param {Map<string, string[]>} graph
 * @returns {string[][]} файлы каждого цикла по порядку обхода
 */
export function findCycles(graph) {
  let index = 0;
  /** @type {Map<string, number>} */ const order = new Map();
  /** @type {Map<string, number>} */ const low = new Map();
  /** @type {string[]} */ const stack = [];
  const onStack = new Set();
  /** @type {string[][]} */ const cycles = [];
  /** @param {string} node */
  const visit = (node) => {
    order.set(node, index);
    low.set(node, index);
    index++;
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!order.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node) ?? 0, low.get(next) ?? 0));
      } else if (onStack.has(next)) low.set(node, Math.min(low.get(node) ?? 0, order.get(next) ?? 0));
    }
    if (low.get(node) === order.get(node)) {
      /** @type {string[]} */
      const component = [];
      let top;
      do {
        top = stack.pop();
        onStack.delete(top);
        component.push(top);
      } while (top !== node);
      if (component.length > 1 || (graph.get(node) ?? []).includes(node)) cycles.push(component.sort());
    }
  };
  for (const node of [...graph.keys()].sort()) if (!order.has(node)) visit(node);
  return cycles;
}

/**
 * @param {{ path: string; text: string }[]} files файлы в области проверки
 * @param {string} root корень репозитория
 * @returns {{ path: string; line: number; rule: string }[]}
 */
export function importCycleViolations(files, root) {
  const exists = (candidate) => existsSync(join(root, candidate));
  const graph = new Map(files.map((file) => [file.path, runtimeImports(file.path, file.text, exists)]));
  return findCycles(graph).map((cycle) => ({ path: cycle[0], line: 1, rule: `import-cycle: ${cycle.join(' -> ')}` }));
}
