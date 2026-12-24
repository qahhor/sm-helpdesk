import { expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('@/i18n/locales', async (original) => {
  const config = await original<typeof import('@/i18n/locales')>();
  return { ...config, LOCALES: [...config.LOCALES, 'tt'] };
});

test('Markdown справки использует все языки из конфигурации', async () => {
  const { default: config } = await import('../../next.config');
  const routes = await config.rewrites?.();
  expect(routes).toMatchObject({ beforeFiles: [{ source: '/:locale(ru|uz|en|tt)/kb/a/:ref.md' }] });
});

test('экран ошибки загружает словарь проверенного языка без второго списка', async () => {
  const source = readFileSync('src/app/global-error.tsx', 'utf8');
  expect(source).toContain('isLocale(first)');
  expect(source).toContain('import(`../../messages/${locale}.json`)');
  for (const locale of ['ru', 'uz', 'en']) {
    const messages = await import(`../../messages/${locale}.json`);
    expect(messages.default.common.error.title.length).toBeGreaterThan(0);
  }
});
