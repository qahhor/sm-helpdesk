import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { kbArticle, kbHelpSite, kbSection, runMark } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';

// Отдельные справки (EXT1-4d, KX-2; решение 0347): главная справки партнёров со своей полосой, разделами и поиском
// внутри неё; на страницах её раздела и статьи полоса справки и крошки от её главной; общая справка её не показывает;
// своя карта сайта и llms.txt. Телефон 360 и ноутбук 1280, без серьёзных нарушений axe.

const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('справка партнёров: своя главная, полоса на статье, общая справка без неё, свои карта сайта и llms.txt', async ({ page }) => {
  const mark = runMark();
  const site = await kbHelpSite(`Партнёры ${mark}`);
  const section = await kbSection(site.space, { ru: `Подключение ${mark}` });
  const article = await kbArticle({ title: `Договор партнёра ${mark}`, section, space: site.space });
  const mainSection = await kbSection('help', { ru: `Касса ${mark}` });
  const mainArticle = await kbArticle({ title: `Закрытие смены ${mark}`, section: mainSection });

  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/ru/kb/${site.code}`);
    const hero = page.getByTestId('reader-site-hero');
    await expect(hero.getByRole('heading', { level: 1, name: site.name })).toBeVisible();
    await expect(hero).toHaveAttribute('data-accent', 'teal');
    await expect(page.getByRole('link', { name: new RegExp(`Подключение ${mark}`) })).toBeVisible();
    await expect(page.getByText(`Касса ${mark}`)).toHaveCount(0);
    // Поле поиска на экране одно: строка в шапке скрыта первым экраном справки.
    await expect(page.locator('[data-slot="kb-search"] input[type="search"]:visible')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await serious(page), `главная справки ${width}`).toEqual([]);

    await page.goto(`/ru/kb/a/${article.ref}`);
    const band = page.getByTestId('reader-site-band');
    await expect(band.getByRole('link', { name: site.name })).toHaveAttribute('href', `/ru/kb/${site.code}`);
    await expect(page.getByRole('navigation', { name: 'Путь к странице' }).getByRole('link').first()).toHaveText(site.name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await serious(page), `статья справки ${width}`).toEqual([]);
  }

  // Общая справка: раздела справки нет, у её статьи полосы нет.
  await page.goto('/ru/kb');
  await expect(page.getByText(`Подключение ${mark}`)).toHaveCount(0);
  await page.goto(`/ru/kb/a/${mainArticle.ref}`);
  await expect(page.getByTestId('reader-site-band')).toHaveCount(0);

  const read = async (url: string) => {
    const response = await page.request.get(url);
    expect(response.status(), url).toBe(200);
    return response.text();
  };
  const map = await read(`/sites/${site.code}/sitemap.xml`);
  expect(map).toContain(`/ru/kb/a/${article.number}-`);
  expect(map).not.toContain(`/ru/kb/a/${mainArticle.number}-`);
  expect(await read('/sitemap.xml')).toContain(`/sites/${site.code}/sitemap.xml`);
  expect(await read('/robots.txt')).toContain(`/sites/${site.code}/sitemap.xml`);
  expect(await read('/sitemap-ru.xml')).not.toContain(`/ru/kb/a/${article.number}-`);
  expect(await read(`/sites/${site.code}/llms.txt`)).toContain(article.title);
  expect(await read('/llms.txt')).not.toContain(article.title);
  expect((await page.request.get(`/sites/nosuch-${mark}/sitemap.xml`)).status()).toBe(404);
  expect((await page.request.get(`/ru/kb/nosuch-${mark}`)).status()).toBe(404);
});

test('экран пространства: управляющий видит форму отдельной справки с адресом и цветом', async ({ browser }) => {
  const site = await kbHelpSite(`Дилеры ${runMark()}`, 'green');
  const context = await browser.newContext({ storageState: storageStateOf('admin') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/kb/spaces/${site.space}`);
  const form = page.getByTestId('space-help-site');
  await expect(form.getByRole('heading', { name: 'Отдельная справка' })).toBeVisible();
  await expect(form.getByLabel('Адрес справки')).toHaveValue(site.code);
  await expect(form.getByLabel('Цвет полосы')).toHaveValue('green');
  await expect(form.getByTestId('space-help-site-link')).toHaveAttribute('href', `/ru/kb/${site.code}`);
  expect(await serious(page)).toEqual([]);
  await context.close();
});
