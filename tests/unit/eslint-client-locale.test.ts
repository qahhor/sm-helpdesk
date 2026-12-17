import { ESLint } from 'eslint';
import { resolve } from 'node:path';
import { beforeAll, expect, test } from 'vitest';

// Язык в коде экранов берётся из адреса через useLocale из @/i18n/navigation. Клиентского поставщика next-intl в
// портале нет (src/i18n/navigation.tsx), поэтому useLocale из next-intl в клиентском компоненте роняет страницу:
// так падал редактор правил и макросов с несохранённой правкой (план AU2, разбор браузерного прогона).

const root = resolve(import.meta.dirname, '../..');
const FILE = resolve(root, 'src/ui/components/sample-notice.tsx');
let eslint: ESLint;

// Первый разбор загружает настройку проекта и парсер TypeScript: прогрев со своим пределом (план AU2, И3-4).
beforeAll(async () => {
  eslint = new ESLint({ cwd: root });
  await eslint.lintText('export const x = 1;\n', { filePath: FILE });
}, 60_000);

async function restricted(source: string, filePath = FILE): Promise<string[]> {
  const [result] = await eslint.lintText(`'use client';\n${source}\nexport const y = 1;\n`, { filePath });
  return (result?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

test.each([
  ['src/ui/components/sample-notice.tsx'],
  ['src/app/[locale]/(agent)/agent/settings/rules/Sample.tsx'],
  ['src/app/[locale]/(portal)/Sample.tsx'],
  ['src/app/[locale]/(public)/kb/Sample.tsx'],
])('useLocale из next-intl запрещён: %s', async (file) => {
  const messages = await restricted("import { useLocale } from 'next-intl';", resolve(root, file));
  expect(messages.join('\n')).toContain('@/i18n/navigation');
});

test('свой useLocale и переводы next-intl на сервере разрешены', async () => {
  expect(await restricted("import { useLocale } from '@/i18n/navigation';")).toEqual([]);
  expect(await restricted("import { getLocale, getTranslations } from 'next-intl/server';")).toEqual([]);
  expect(await restricted("import { useTranslations } from 'next-intl';")).toEqual([]);
});
