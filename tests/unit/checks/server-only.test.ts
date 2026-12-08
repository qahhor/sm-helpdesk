import { expect, test } from 'vitest';
import { findMissingServerOnly, requiresServerOnly, SERVER_ONLY_EXCEPTIONS, serverOnlyExceptionImports, staleServerOnlyExceptions } from '../../../scripts/checks/server-only.mjs';

test('файл окружения и файлы базы обязаны начинаться с server-only', () => {
  expect(requiresServerOnly('src/env.ts')).toBe(true);
  expect(requiresServerOnly('src/db/client.ts')).toBe(true);
  expect(requiresServerOnly('src/modules/hdt/core.ts')).toBe(true);
  expect(requiresServerOnly('src/modules/hdt/api.ts')).toBe(true);
  expect(requiresServerOnly('src/modules/hdt/util.ts')).toBe(false);
  expect(requiresServerOnly('src/ui/Button.tsx')).toBe(false);
});

test('отсутствие импорта находится', () => {
  expect(findMissingServerOnly('src/env.ts', "import { z } from 'zod';")).toBe(true);
});

test('импорт первой строкой проходит', () => {
  expect(findMissingServerOnly('src/env.ts', "import 'server-only';\nimport { z } from 'zod';")).toBe(false);
  expect(findMissingServerOnly('src/db/client.ts', '// клиент базы\nimport "server-only";\n')).toBe(false);
});

test('импорт после другого кода не засчитывается', () => {
  expect(findMissingServerOnly('src/env.ts', "import { z } from 'zod';\nimport 'server-only';")).toBe(true);
});

test('файлы вне области не проверяются', () => {
  expect(findMissingServerOnly('src/ui/Button.tsx', 'export {}')).toBe(false);
});

// Веха CA, поток А (T14, решение 0311): server-only во всех файлах папок api/ и core/ модулей, исключения перечнем.

test('CA-S2: файл в папке api/ или core/ модуля без server-only падает, .tsx учитывается', () => {
  expect(requiresServerOnly('src/modules/hdt/api/replies.ts')).toBe(true);
  expect(requiresServerOnly('src/modules/hdt/core/sla/clock.ts')).toBe(true);
  expect(requiresServerOnly('src/modules/hdk/api/export-print-view.tsx')).toBe(true);
  expect(requiresServerOnly('src/modules/hdt/pref.ts')).toBe(false);
  expect(requiresServerOnly('src/modules/hdt/api/readme.md')).toBe(false);
  expect(findMissingServerOnly('src/modules/hdt/api/replies.ts', "import { withActor } from '@/db/with-actor';")).toBe(true);
  expect(findMissingServerOnly('src/modules/hdk/api/view.tsx', 'export const View = () => null;')).toBe(true);
  expect(findMissingServerOnly('src/modules/hdk/api/view.tsx', "import 'server-only';\nexport const View = () => null;")).toBe(false);
  expect(findMissingServerOnly('src/modules/hdk/api/view.tsx', "import 'server-only';\r\nexport const View = () => null;")).toBe(false);
});

test('CA-S2: файл из перечня исключений не обязан начинаться с server-only, у каждого исключения причина', () => {
  expect(SERVER_ONLY_EXCEPTIONS.size).toBeGreaterThan(0);
  for (const [path, reason] of SERVER_ONLY_EXCEPTIONS) {
    expect(path).toMatch(/^src\/modules\/[^/]+\/(?:api|core)\//);
    expect(reason.length, path).toBeGreaterThan(20);
    expect(requiresServerOnly(path), path).toBe(false);
  }
  expect(findMissingServerOnly('src/modules/hdk/api/search-paths.ts', "export { helpArticlePath } from '../urls';")).toBe(false);
});

test('CA-S2: файл из перечня исключений с импортом базы, окружения, секретов или серверного файла падает', () => {
  const path = 'src/modules/hdk/api/search-paths.ts';
  expect(serverOnlyExceptionImports(path, "export { helpArticlePath } from '../urls';\nimport type { Actor } from '@/db/with-actor';")).toEqual([]);
  for (const spec of ['@/db/with-actor', '@/db', '@/env', '@/security/csp', 'postgres', 'drizzle-orm', 'drizzle-orm/pg-core', '@/modules/hdt/api', '../core', './answer', '@/modules/hdu/core/claims'])
    expect(serverOnlyExceptionImports(path, `import { x } from '${spec}';`), spec).toEqual([spec]);
  expect(serverOnlyExceptionImports(path, "export { y } from '@/env';")).toEqual(['@/env']);
  expect(serverOnlyExceptionImports(path, "const m = await import('@/db/client');")).toEqual(['@/db/client']);
  // Другой файл из перечня исключений и общие файлы модуля разрешены.
  expect(serverOnlyExceptionImports(path, "import { a } from './constants';\nimport { b } from '../pref';\nimport { c } from '@/lib/uz-latin';")).toEqual([]);
  // Вне перечня проверка импортов не действует.
  expect(serverOnlyExceptionImports('src/modules/hdt/api/replies.ts', "import { x } from '@/db';")).toEqual([]);
});

test('CA-S2: исключение, которое больше не нужно, находится', () => {
  const read = (path: string): string | null => {
    if (path === 'src/modules/hdk/api/search-paths.ts') return "import 'server-only';\nexport {};";
    if (path === 'src/modules/hdk/api/constants.ts') return null;
    return 'export {};';
  };
  const stale = staleServerOnlyExceptions(read);
  expect(stale).toContain('src/modules/hdk/api/search-paths.ts');
  expect(stale).toContain('src/modules/hdk/api/constants.ts');
  expect(stale).not.toContain('src/modules/hdk/api/doc-rules.ts');
});
