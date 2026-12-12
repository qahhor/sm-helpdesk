import { expect, test } from 'vitest';
import { modulePairs, modulePairViolations } from '../../../scripts/checks/module-pairs.mjs';

// Список разрешённых пар зависимостей модулей (разбор модуля hda, план MR3, правило границ; решение 0360): новая пара
// "модуль берёт api другого модуля" роняет pnpm check, пара из списка без единого импорта тоже (список не стареет).

const files = [
  { path: 'src/modules/hda/api/run.ts', text: "import { writeAudit } from '@/modules/hdc/api';\nimport type { Locale } from '@/modules/hdk/pref';\nimport { x } from '../core/runs';" },
  { path: 'src/modules/hdk/api/draft.ts', text: "import 'server-only';\n\nimport { requestArticleDraft } from '@/modules/hda/api/kb-draft';" },
  { path: 'src/modules/hdk/api/types.ts', text: "import type { RunOutcome } from '@/modules/hda/api/run';" },
  { path: 'src/app/page.tsx', text: "import { a } from '@/modules/hdp/api';" },
];

test('пара: модуль файла и модуль из пути @/modules/*/api; pref, свой модуль и файлы вне модулей не считаются', () => {
  expect(modulePairs(files)).toEqual(
    new Map([
      ['hda>hdc', { path: 'src/modules/hda/api/run.ts', line: 1 }],
      ['hdk>hda', { path: 'src/modules/hdk/api/draft.ts', line: 3 }],
    ]),
  );
});

test('новая пара и пара списка без импортов дают нарушения; совпадающий список чистый', () => {
  expect(modulePairViolations(files, ['hda>hdc', 'hdk>hda'])).toEqual([]);
  expect(modulePairViolations(files, ['hda>hdc', 'hdp>hdt'])).toEqual([
    { path: 'src/modules/hdk/api/draft.ts', line: 3, rule: 'module-pair: новая зависимость hdk>hda, добавьте её в scripts/checks/module-pairs.json с решением' },
    { path: 'scripts/checks/module-pairs.json', line: 1, rule: 'module-pair: пара hdp>hdt не используется, уберите её из списка' },
  ]);
});
