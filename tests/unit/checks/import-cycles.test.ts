import { expect, test } from 'vitest';
import { findCycles, runtimeImports } from '../../../scripts/checks/import-cycles.mjs';

// Проверка циклов импорта модулей (разбор модуля hdk, план MR2, пункт Л; решение 0330).

const exists = (path: string) => ['src/modules/hdk/core/publish.ts', 'src/modules/hdk/core/translations.ts', 'src/modules/hdk/core/original.ts', 'src/modules/hdc/api.ts'].includes(path);

test('импорты с кодом считаются, импорты только типов и пакеты нет', () => {
  const text = [
    "import 'server-only';",
    "import { and } from 'drizzle-orm';",
    "import { changedSinceTx } from './translations';",
    "import type { OriginalText } from './original';",
    "import { type OriginalText as O } from './original';",
    "export { originalPublishedTx } from './original';",
    "import { writeAudit } from '@/modules/hdc/api';",
  ].join('\n');
  expect(runtimeImports('src/modules/hdk/core/publish.ts', text, exists)).toEqual(['src/modules/hdk/core/translations.ts', 'src/modules/hdk/core/original.ts', 'src/modules/hdc/api.ts']);
});

test('цикл двух файлов находится, граф без цикла чистый', () => {
  const cyclic = new Map([
    ['src/modules/hdk/core/publish.ts', ['src/modules/hdk/core/translations.ts']],
    ['src/modules/hdk/core/translations.ts', ['src/modules/hdk/core/publish.ts']],
  ]);
  expect(findCycles(cyclic)).toEqual([['src/modules/hdk/core/publish.ts', 'src/modules/hdk/core/translations.ts']]);
  const fixed = new Map([
    ['src/modules/hdk/core/publish.ts', ['src/modules/hdk/core/original.ts']],
    ['src/modules/hdk/core/translations.ts', ['src/modules/hdk/core/original.ts']],
    ['src/modules/hdk/core/original.ts', []],
  ]);
  expect(findCycles(fixed)).toEqual([]);
});
