// Выбор тестов по изменённым файлам для режима "только затронутое" (pnpm affected; план W14, мера 7).
//
// Правило режима: набор сужается только там, где связь файла с тестами известна. Тесты с базой выбирает сам Vitest по
// графу импортов (vitest related); правка миграций, сценариев базы, настройки тестов и состава пакетов запускает весь
// набор. Браузерные тесты идут против собранного приложения, графа импортов у них нет: выбираются изменённые файлы
// тестов и файлы, которые импортируют изменённый помощник; остальное называет человек ключом --e2e.
// Режим не заменяет полный прогон перед слиянием.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/** Правка любого из этих путей запускает тесты с базой целиком. */
const INTEGRATION_ALL = [/^drizzle\//, /^scripts\/db\//, /^tests\/integration\/setup\//, /^vitest\.config\.mts$/, /^package\.json$/, /^pnpm-lock\.yaml$/, /^tsconfig\.json$/];
/** Файлы, связь которых с тестами с базой видна по импортам. */
const INTEGRATION_RELATED = /^(?:src|tests\/integration|tests\/stubs|tests\/helpers|scripts|messages|content)\/.*\.(?:ts|tsx|mts|mjs|json)$/;
/** Правка любого из этих путей запускает браузерные тесты целиком. */
const E2E_ALL = [/^playwright\.config\.ts$/, /^tests\/e2e\/global-setup\.ts$/, /^tests\/e2e\/[^/]+\.setup\.ts$/, /^scripts\/(?:dev-up|start-standalone|mock-[a-z-]+)\.mjs$/];
const E2E_TEST = /^tests\/e2e\/[^/]+\.(?:spec|setup)\.ts$/;

/**
 * Изменённые файлы ветки: коммиты после общего предка с base, правки рабочей копии и новые файлы.
 * @param {string} root @param {string} base @returns {string[]}
 */
export function changedFiles(root, base) {
  const git = (/** @type {string[]} */ args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const lines = (/** @type {string} */ text) => text.split('\0').filter(Boolean);
  const mergeBase = git(['merge-base', base, 'HEAD']).trim();
  return [
    ...new Set([
      ...lines(git(['diff', '--name-only', '-z', mergeBase, 'HEAD'])),
      ...lines(git(['diff', '--name-only', '-z', 'HEAD'])),
      ...lines(git(['ls-files', '-z', '--others', '--exclude-standard'])),
    ]),
  ].sort();
}

/**
 * Файлы каталога tests/e2e, которые импортируют изменённые помощники, прямо или через другой помощник.
 * @param {string} root @param {string[]} changedHelpers пути от корня
 * @returns {string[]}
 */
function e2eImporters(root, changedHelpers) {
  const dir = resolve(root, 'tests/e2e');
  /** @type {string[]} */
  const files = [];
  const walk = (/** @type {string} */ folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('__') || entry.name.startsWith('.')) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts')) files.push(path);
    }
  };
  walk(dir);
  /** @type {Map<string, string[]>} файл и его относительные импорты, приведённые к путям файлов */
  const imports = new Map();
  for (const file of files) {
    const found = [...readFileSync(file, 'utf8').matchAll(/from '(\.{1,2}\/[^']+)'/g)].map((match) => {
      const target = resolve(dirname(file), /** @type {string} */ (match[1]));
      return [target, `${target}.ts`, join(target, 'index.ts')].find((candidate) => files.includes(candidate)) ?? target;
    });
    imports.set(file, found);
  }
  const affected = new Set(changedHelpers.map((path) => resolve(root, path)));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [file, targets] of imports)
      if (!affected.has(file) && targets.some((target) => affected.has(target))) {
        affected.add(file);
        grew = true;
      }
  }
  return [...affected].map((file) => relative(root, file).replaceAll('\\', '/')).filter((path) => E2E_TEST.test(path)).sort();
}

/**
 * @param {string} root
 * @param {string[]} files изменённые файлы, пути от корня
 * @param {string[]} extraE2e файлы браузерных тестов, названные человеком
 * @returns {{ integration: 'all' | string[]; e2e: 'all' | string[]; notes: string[] }}
 */
export function selectAffected(root, files, extraE2e) {
  const notes = [];
  const present = files.filter((file) => existsSync(resolve(root, file)));

  /** @type {'all' | string[]} */
  let integration;
  const trigger = files.find((file) => INTEGRATION_ALL.some((rule) => rule.test(file)));
  if (trigger) {
    integration = 'all';
    notes.push(`тесты с базой идут целиком: изменён ${trigger}`);
  } else {
    integration = present.filter((file) => INTEGRATION_RELATED.test(file));
    // Набор изоляции идёт при любой правке кода: связь политики с кодом по импортам видна не всегда.
    if (integration.some((file) => file.startsWith('src/'))) {
      const isolation = readdirSync(resolve(root, 'tests/integration/isolation'))
        .filter((name) => name.endsWith('.test.ts'))
        .map((name) => `tests/integration/isolation/${name}`);
      integration = [...new Set([...integration, ...isolation])];
    }
    if (integration.length > 0) notes.push(`тесты с базой: по импортам ${integration.length} файлов (vitest related), набор изоляции включён`);
  }

  /** @type {'all' | string[]} */
  let e2e;
  const e2eTrigger = files.find((file) => E2E_ALL.some((rule) => rule.test(file)));
  if (e2eTrigger) {
    e2e = 'all';
    notes.push(`браузерные тесты идут целиком: изменён ${e2eTrigger}`);
  } else {
    const helpers = present.filter((file) => file.startsWith('tests/e2e/') && !E2E_TEST.test(file) && file.endsWith('.ts'));
    const own = present.filter((file) => E2E_TEST.test(file));
    const extra = extraE2e.filter((file) => existsSync(resolve(root, file)));
    for (const missing of extraE2e.filter((file) => !extra.includes(file))) notes.push(`--e2e: файла ${missing} нет`);
    e2e = [...new Set([...own, ...(helpers.length > 0 ? e2eImporters(root, helpers) : []), ...extra])].sort();
    if (e2e.length > 0) notes.push(`браузерные тесты: ${e2e.length} файлов`);
    if (files.some((file) => file.startsWith('src/')) && extra.length === 0)
      notes.push('изменён src/: браузерные тесты по коду не выбираются, назовите файлы ключом --e2e; полный набор обязателен перед слиянием');
  }
  return { integration, e2e, notes };
}
