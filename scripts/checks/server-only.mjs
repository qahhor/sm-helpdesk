// Серверный код не попадает в браузер (ТЗ 9.4, правило 5; T14):
// файл окружения, слой базы и сервисы модулей (api.ts, core.ts и все файлы папок api/ и core/) начинаются с
// `import 'server-only'`. Исключения только перечнем ниже, у каждого причина (веха CA, решение 0311): файл импортирует
// клиентский компонент или граница запросов (src/proxy.ts). Файл из перечня не может импортировать базу, окружение,
// секреты и другой файл, обязанный быть server-only.

const SCOPE = [/^src\/env\.ts$/, /^src\/db\/[^/]+\.ts$/, /^src\/modules\/[^/]+\/(?:api|core)\.ts$/, /^src\/modules\/[^/]+\/(?:api|core)\/.+\.tsx?$/];

/** Файлы папок api/ и core/ без `import 'server-only'`: путь и причина. */
export const SERVER_ONLY_EXCEPTIONS = new Map([
  ['src/modules/hdk/api/coedit-merge.ts', 'чистое слияние черновика по блокам и хеши блоков (решение 0346); импортирует клиентский компонент SolutionWorkspace'],
  ['src/modules/hdk/api/constants.ts', 'чистые константы и правила длины полей базы знаний; импортирует клиентский компонент SectionEditPanel'],
  ['src/modules/hdk/api/markdown-html.ts', 'чистый разбор Markdown; редактор статьи загружает его при вставке'],
  ['src/modules/hdk/api/doc-rules.ts', 'чистые правила документа и разбор адреса видео; импортирует клиентский компонент VideoPlayer'],
  ['src/modules/hdk/api/glossary-rules.ts', 'чистые правила глоссария и поиск терминов в тексте; импортирует подсветка редактора SolutionEditor'],
  ['src/modules/hdk/api/quality-hash.ts', 'чистая отметка узла документа для проверки качества; импортирует клиентский компонент QualityPanel'],
  ['src/modules/hdk/api/search-paths.ts', 'адреса страниц справки и коды вступления ответа; импортирует клиентский компонент SearchBox'],
  ['src/modules/hdu/api/session-cookie.ts', 'продление куки сессии по её имени и сроку, без базы; импортирует граница запросов src/proxy.ts'],
]);

/** Модули, которые файл из перечня исключений не может импортировать: база, окружение, секреты. */
const FORBIDDEN_FOR_EXCEPTIONS = [/^@\/db(?:\/|$)/, /^@\/env(?:\/|$)/, /^@\/security(?:\/|$)/, /^postgres(?:\/|$)/, /^drizzle-orm(?:\/|$)/, /^pg(?:\/|$)/, /^server-only$/];

/**
 * @param {string} path путь от корня репозитория
 * @returns {boolean} обязан ли файл начинаться с `import 'server-only'`
 */
export function requiresServerOnly(path) {
  return !SERVER_ONLY_EXCEPTIONS.has(path) && SCOPE.some((re) => re.test(path));
}

/** @param {string} text */
const startsWithServerOnly = (text) => {
  // Первая строка кода: пропускаются пустые строки и комментарии.
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const first = withoutComments.split('\n').find((line) => line.trim() !== '' && !line.trim().startsWith('//'));
  return /^\s*import\s+['"]server-only['"]\s*;?\s*$/.test(first ?? '');
};

/**
 * @param {string} path путь от корня репозитория
 * @param {string} text
 * @returns {boolean} true, если файл обязан начинаться с `import 'server-only'` и не начинается
 */
export function findMissingServerOnly(path, text) {
  if (!requiresServerOnly(path)) return false;
  return !startsWithServerOnly(text);
}

/**
 * Путь файла, на который указывает импорт, без расширения (`@/` и относительные пути); внешний пакет: null.
 * @param {string} from
 * @param {string} spec
 * @returns {string | null}
 */
function targetOf(from, spec) {
  if (spec.startsWith('@/')) return `src/${spec.slice(2)}`;
  if (!spec.startsWith('.')) return null;
  const parts = from.split('/').slice(0, -1);
  for (const part of spec.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/**
 * Запрещённые импорты файла из перечня исключений (вне перечня: пусто). Импорт только типов разрешён: в сборку он не
 * попадает.
 * @param {string} path путь от корня репозитория
 * @param {string} text
 * @returns {string[]} строки импорта
 */
export function serverOnlyExceptionImports(path, text) {
  if (!SERVER_ONLY_EXCEPTIONS.has(path)) return [];
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const specs = [
    ...[...code.matchAll(/(?:^|[;\n])\s*(import|export)\s+(type\s+)?[^'";]*?\sfrom\s*['"]([^'"]+)['"]/g)].filter((m) => !m[2]).map((m) => m[3]),
    ...[...code.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]),
    ...[...code.matchAll(/(?:^|[;\n])\s*import\s+['"]([^'"]+)['"]/g)].map((m) => m[1]),
  ];
  return [...new Set(specs)].filter((spec) => {
    if (FORBIDDEN_FOR_EXCEPTIONS.some((re) => re.test(spec))) return true;
    const target = targetOf(path, spec);
    if (target === null) return false;
    const candidates = [`${target}.ts`, `${target}.tsx`, `${target}/index.ts`];
    // Другой файл из перечня исключений разрешён: без файловой системы путь ./constants мог бы значить и папку.
    return !candidates.some((file) => SERVER_ONLY_EXCEPTIONS.has(file)) && candidates.some(requiresServerOnly);
  });
}

/**
 * Исключения, которые больше не нужны: файла нет или он уже начинается с server-only.
 * @param {(path: string) => string | null} readText
 * @returns {string[]}
 */
export function staleServerOnlyExceptions(readText) {
  return [...SERVER_ONLY_EXCEPTIONS.keys()].filter((path) => {
    const text = readText(path);
    return text === null || startsWithServerOnly(text);
  });
}
