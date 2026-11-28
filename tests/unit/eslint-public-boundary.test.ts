import { ESLint } from 'eslint';
import { resolve } from 'node:path';
import { beforeAll, expect, test } from 'vitest';

// Правило линтера для группы (public) (веха K0, задача 1; ТЗ 18.10, строка 4854): открытая страница не читает сессию
// и куки и не берёт актора, кроме public. Из модулей ей доступны только файлы api/public. Проверка на образцах
// через ESLint API с настройкой проекта.

const root = resolve(import.meta.dirname, '../..');
const PAGE = resolve(root, 'src/app/[locale]/(public)/kb/sample/page.tsx');
let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({ cwd: root });
});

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
