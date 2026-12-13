import { expect, test } from '@playwright/test';
import { indexed, kbArticle, kbSection, paragraph } from './helpers/kb-reader';

// Решение 0470: выдачу открытой справки рисует сервер в первом ответе. Статьи есть в разметке до скриптов страницы,
// поэтому главное содержимое не ждёт запроса из браузера, а список не вставляется под уже показанной страницей.
test('поиск открытой справки: статьи в первом ответе сервера, без скриптов', async ({ request, page }) => {
  const mark = `ssr${Date.now().toString(36)}`.replace(/\d/g, '');
  const section = await kbSection('help', { ru: `Касса ${mark}` });
  const article = await kbArticle({ title: `Закрытие кассовой смены ${mark}`, section, blocks: [paragraph(`Смена ${mark} закрывается в разделе Касса.`)] });
  await indexed(article);
  const path = `/ru/kb/search?${new URLSearchParams({ q: `закрытие смены ${mark}` })}`;
  const html = await (await request.get(path)).text();
  expect(html).toContain(`Закрытие кассовой смены ${mark}`);
  expect(html).toMatch(/data-testid="kb-search-results" data-state="done"/);
  // В браузере выдача та же и второй раз не запрашивается.
  const searches: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/kb/search?')) searches.push(r.url()); });
  await page.goto(path);
  await expect(page.getByTestId('kb-search-articles')).toContainText(`Закрытие кассовой смены ${mark}`);
  await expect(page.getByTestId('kb-search-results')).not.toHaveAttribute('data-answer', 'waiting', { timeout: 20_000 });
  expect(searches).toEqual([]);
});
