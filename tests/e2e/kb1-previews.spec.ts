import { expect, type Page, test } from '@playwright/test';
import { kbArticle, kbSection, runMark } from './helpers/kb-reader';

// План KB1, решение 8 (KB1-г): ссылка на статью, раздел и главную открытой справки в Telegram и WhatsApp показывает
// заголовок, "Коротко" и картинку превью. Картинку собирает сервер (opengraph-image маршрута), без внешних запросов.

test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'narrow', 'мета-теги и картинка не зависят от ширины экрана');
});

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Значение мета-тега property="og:..." или name="twitter:...". */
const meta = (page: Page, key: string) => page.locator(`head meta[property="${key}"], head meta[name="${key}"]`).first().getAttribute('content');

/** Путь и строка запроса полного адреса картинки: портал в тесте отвечает на адресе baseURL. */
const local = (url: string) => {
  const parsed = new URL(url);
  return parsed.pathname + parsed.search;
};

async function expectPng(page: Page, url: string) {
  const response = await page.request.get(local(url));
  expect(response.status(), url).toBe(200);
  expect(response.headers()['content-type'], url).toBe('image/png');
  expect([...(await response.body()).subarray(0, 8)], url).toEqual(PNG_SIGNATURE);
  // Картинка открытой зоны не ставит кук.
  expect(response.headers()['set-cookie'], url).toBeUndefined();
}

test('article page carries open graph and twitter tags, its preview image is a 1200x630 png', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Склад ${mark}` });
  const article = await kbArticle({ title: `Остаток не сходится ${mark}`, section });

  expect((await page.goto(`/ru/kb/a/${article.ref}`))!.status()).toBe(200);
  expect(await meta(page, 'og:title')).toBe(article.title);
  expect(await meta(page, 'og:description')).toBe(`Коротко: ${article.title}`);
  expect(await meta(page, 'og:type')).toBe('article');
  expect(await meta(page, 'og:locale')).toBe('ru_RU');
  expect(await meta(page, 'og:site_name')).toBe('Справка Smartup');
  expect(await meta(page, 'og:url')).toMatch(new RegExp(`/ru/kb/a/${article.ref}$`));
  expect(await meta(page, 'article:modified_time')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  expect(await meta(page, 'twitter:card')).toBe('summary_large_image');
  expect(await meta(page, 'og:image:width')).toBe('1200');
  expect(await meta(page, 'og:image:height')).toBe('630');
  const image = await meta(page, 'og:image');
  // Полный адрес от HUB_URL (metadataBase), картинка своя у статьи; twitter берёт ту же.
  expect(image).toMatch(new RegExp(`^https?://[^/]+/ru/kb/a/${article.ref}/opengraph-image`));
  expect(await meta(page, 'twitter:image')).toBe(image);
  await expectPng(page, image!);

  // Неизвестная статья: картинки нет, как и страницы.
  const missing = await page.request.get(local(image!).replace(`/a/${article.ref}/`, '/a/999999999/'));
  expect(missing.status()).toBe(404);
});

test('section and home pages have their own preview images', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Банк ${mark}` });
  await kbArticle({ title: `Сверка банка ${mark}`, section });

  expect((await page.goto(`/ru/kb/s/${section.ref}`))!.status()).toBe(200);
  expect(await meta(page, 'og:type')).toBe('website');
  expect(await meta(page, 'twitter:card')).toBe('summary_large_image');
  const sectionImage = await meta(page, 'og:image');
  expect(sectionImage).toMatch(new RegExp(`/ru/kb/s/${section.ref}/opengraph-image`));
  await expectPng(page, sectionImage!);

  expect((await page.goto('/uz/kb'))!.status()).toBe(200);
  expect(await meta(page, 'og:type')).toBe('website');
  expect(await meta(page, 'og:locale')).toBe('uz_UZ');
  const homeImage = await meta(page, 'og:image');
  expect(homeImage).toMatch(/\/uz\/kb\/opengraph-image/);
  await expectPng(page, homeImage!);
});
