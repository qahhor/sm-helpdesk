import { ESLint } from 'eslint';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, expect, test, vi } from 'vitest';

// Тест читает весь репозиторий или запускает eslint: при полном прогоне под нагрузкой 5 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 30_000 });

// Правило линтера для группы (public) (веха K0, задача 1; ТЗ 18.10, строка 4854): открытая страница не читает сессию
// и куки и не берёт актора, кроме public. Из модулей ей доступны только файлы api/public. Проверка на образцах
// через ESLint API с настройкой проекта.

const root = resolve(import.meta.dirname, '../..');
const PAGE = resolve(root, 'src/app/[locale]/(public)/kb/sample/page.tsx');
let eslint: ESLint;

// Первый разбор загружает настройку проекта и парсер TypeScript: под нагрузкой полного прогона это дольше 5 секунд
// одного теста. Прогрев в подготовке со своим пределом (план AU2, И3-4).
beforeAll(async () => {
  eslint = new ESLint({ cwd: root });
  await eslint.lintText('export default function Page() { return null; }\n', { filePath: PAGE });
}, 60_000);

async function restricted(source: string, filePath = PAGE): Promise<string[]> {
  const [result] = await eslint.lintText(`${source}\nexport default function Page() { return null; }\n`, { filePath });
  return (result?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

test.each([
  ["import { requireClient } from '@/modules/hdu/api';", 'модуль идентичности'],
  ["import { clientSolutionPage } from '@/modules/hdk/api/client';", 'api клиента'],
  ["import { suggestForClient } from '@/modules/hdk/api';", 'api модуля целиком'],
  ["import { readPublishedSolution } from '@/modules/hdk/api/articles';", 'другой файл api'],
  ["import { cookies } from 'next/headers';", 'сессия через заголовки'],
  ["import { cookieValue } from '@/lib/cookies';", 'куки'],
  ["import { withActor } from '@/db/with-actor';", 'база'],
  ["import { kbPublished } from '@/modules/hdk/schema';", 'внутренности модуля'],
  ["import { x } from '../../../../modules/hdk/api/client';", 'относительный путь'],
])('в (public) запрещено: %s (%s)', async (source) => {
  expect(await restricted(source)).not.toEqual([]);
});

test('в (public) разрешены api/public модулей и обычные библиотеки', async () => {
  expect(await restricted("import { publicPublishedArticle } from '@/modules/hdk/api/public';")).toEqual([]);
  expect(await restricted("import { getPolicy } from '@/modules/hdc/api/public';")).toEqual([]);
  expect(await restricted("import { getTranslations } from 'next-intl/server';")).toEqual([]);
});

test('вне (public) правило не действует: кабинет клиента берёт api модуля как раньше', async () => {
  expect(await restricted("import { clientSolutionPage } from '@/modules/hdk/api/client';", resolve(root, 'src/app/[locale]/(portal)/help/sample/page.tsx'))).toEqual([]);
});

// Веха K3, задача Б1: страницы открытой справки. Правило действует в каждом файле kb/**, а сами файлы его не нарушают
// и не читают заголовки запроса.
const KB_DIR = resolve(root, 'src/app/[locale]/(public)/kb');
const KB_SAMPLES = ['layout.tsx', 'page.tsx', 'not-found.tsx', 's/[ref]/page.tsx', 'a/[ref]/page.tsx', 'a/[ref]/files/[id]/route.ts', '[...rest]/page.tsx'];

test.each(KB_SAMPLES)('kb/%s: session, cookies and module internals are forbidden, api/public is allowed', async (file) => {
  const path = resolve(KB_DIR, file);
  for (const source of ["import { currentClient } from '@/modules/hdu/api';", "import { clientHelpArticle } from '@/modules/hdk/api/reader';", "import { headers } from 'next/headers';", "import { withActor } from '@/db/with-actor';"])
    expect(await restricted(source, path), `${file}: ${source}`).not.toEqual([]);
  expect(await restricted("import { publicArticlePage } from '@/modules/hdk/api/public';", path)).toEqual([]);
});

function filesOf(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesOf(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []));
  } catch {
    return [];
  }
}

test('every file of the public kb zone exists and passes the boundary rule', async () => {
  const files = filesOf(KB_DIR);
  for (const sample of KB_SAMPLES) expect(files, sample).toContain(resolve(KB_DIR, sample));
  const results = await eslint.lintFiles(files);
  const broken = results.flatMap((result) => result.messages.filter((m) => m.ruleId === 'no-restricted-imports').map((m) => `${result.filePath}: ${m.message}`));
  expect(broken).toEqual([]);
}, 60_000);
