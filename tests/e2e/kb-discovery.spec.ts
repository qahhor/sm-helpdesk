import { expect, test } from '@playwright/test';
import { kbArticle, kbSection, runMark } from './helpers/kb-reader';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

test('discovery formats follow published audiences, translations and withdrawal', async ({ page }) => {
  const section = await kbSection('help', { ru: 'Публикации ' + runMark() });
  const article = await kbArticle({ title: 'Открытая инструкция', section, copies: { ru: 'Открытая инструкция', en: 'Public guide', uz: 'Yo‘riqnoma' }, machine: ['uz'] });
  const closed = await kbArticle({ title: 'Закрытая инструкция', audience: 'clients', section });
  const path = '/ru/kb/a/' + article.ref;
  const read = async (url: string) => {
    const response = await page.request.get(url);
    expect(response.status(), url).toBe(200);
    return response.text();
  };
  expect(await read('/robots.txt')).toContain('/sitemap.xml');
  expect(await read('/sitemap.xml')).toContain('/sitemap-en.xml');
  expect(await read('/sitemap-ru.xml')).toContain(path);
  expect(await read('/sitemap-ru.xml')).not.toContain('/a/' + closed.number + '-');
  expect(await read('/sitemap-uz.xml')).not.toContain('/a/' + article.number + '-');
  expect(await read('/llms.txt')).toContain('/ru/kb/s/' + section.ref);
  expect(await read('/llms.txt')).not.toContain(closed.title);
  await page.goto(path);
  await expect(page.locator('link[hreflang="en"]')).toHaveAttribute('href', new RegExp('/en/kb/a/' + article.number + '-'));
  await expect(page.locator('link[hreflang="uz"]')).toHaveCount(0);
  expect(await page.locator('script[type="application/ld+json"]').allTextContents()).toEqual(expect.arrayContaining([expect.stringContaining('TechArticle')]));
  expect(await read(path + '.md')).toContain(article.title);
  expect((await page.request.get('/ru/kb/a/' + closed.ref + '.md')).status()).toBe(404);
  expect((await page.request.get('/uz/kb/a/' + article.number + '.md')).status()).toBe(404);
  expect((await page.request.get('/ru/agent/kb', { maxRedirects: 0 })).headers()['x-robots-tag']).toContain('noindex');
  const revised = 'Исправленная рекомендация ' + runMark();
  await dbRows("update hdk_published set summary = $2, published_on = now() where article_number = $1 and locale = 'ru'", [article.number, revised]);
  expect(await read(path)).toContain(revised);
  expect(await read(path + '.md')).toContain(revised);
  await dbRows('delete from hdk_published where article_number = $1', [article.number]);
  expect(await read('/sitemap-ru.xml')).not.toContain(path);
  expect(await read('/llms.txt')).not.toContain('/ru/kb/s/' + section.ref);
  expect((await page.request.get(path)).status()).toBe(404);
  expect((await page.request.get(path + '.md')).status()).toBe(404);
});

test('staff can distinguish a public copy from a preview', async ({ browser }) => {
  const section = await kbSection('help', { ru: 'Редактор ' + runMark() });
  const visible = await kbArticle({ title: 'Проверенная копия', section });
  const privateCopy = await kbArticle({ title: 'Для клиентов', audience: 'clients', section });
  const context = await browser.newContext({ storageState: storageStateOf('admin') });
  const page = await context.newPage();
  await page.goto('/ru/agent/kb');
  await expect(page.getByRole('link', { name: 'Открыть публичную справку' })).toHaveAttribute('href', '/ru/kb');
  await page.goto('/ru/agent/solutions/' + visible.number);
  await expect(page.getByRole('link', { name: 'Открыть опубликованную статью' })).toHaveAttribute('href', '/ru/kb/a/' + visible.ref);
  await page.goto('/ru/agent/solutions/' + privateCopy.number);
  await expect(page.getByRole('link', { name: 'Открыть опубликованную статью' })).toHaveCount(0);
  await context.close();
});
