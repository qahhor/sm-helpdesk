import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { kbArticle, kbSection, paragraph, runMark } from './helpers/kb-reader';

// Версия статьи для печати (веха K3, задача Г3; решение 15 плана K3): отдельная страница /print у статьи в открытой зоне
// и в кабинете на общем компоненте PrintArticle. На ней заголовок, "Коротко", дата обновления, версия Smartup и адрес
// статьи; нет шапки, оценки и комментариев; свёрнутые блоки раскрыты. Страница закрыта от индексации, canonical ведёт на
// статью. Клиентская статья печатается только в кабинете, после входа.

test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'narrow', 'печать проверяется на телефоне и ноутбуке');
});

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3100';

const details = (summary: string, text: string) => ({
  type: 'details',
  attrs: { id: `det${runMark()}` },
  content: [{ type: 'detailsSummary', content: [{ type: 'text', text: summary }] }, paragraph(text)],
});

test('print page has the title, summary, update date, product version and the address of the article, without header, feedback and comments', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Печать ${mark}` });
  const article = await kbArticle({
    title: `Отчёт для печати ${mark}`,
    section,
    summary: `Коротко для печати ${mark}.`,
    productVersion: '5.12',
    blocks: [paragraph(`Текст для печати ${mark}`), details(`Если склад не задан ${mark}`, `Скрытый текст ${mark}`)],
  });
  const response = await page.goto(`/ru/kb/a/${article.ref}/print`);
  expect(response?.status()).toBe(200);
  const print = page.getByTestId('print-article');
  await expect(print.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
  await expect(print).toContainText(`Коротко для печати ${mark}.`);
  await expect(print).toContainText(/Обновлено \d{2}\.\d{2}\.\d{4}/);
  await expect(print).toContainText('Актуально для версии Smartup 5.12');
  await expect(print.getByTestId('print-address')).toHaveText(`${BASE}/ru/kb/a/${article.ref}`);
  await expect(print).toContainText(`Текст для печати ${mark}`);
  // Нет шапки и подвала оболочки, оценки, комментариев, хлебных крошек и "Ещё в разделе".
  await expect(page.getByRole('banner')).toHaveCount(0);
  await expect(page.getByTestId('reader-ask')).toBeHidden();
  await expect(page.getByTestId('article-feedback')).toHaveCount(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByTestId('reader-related')).toHaveCount(0);
  // Закрыта от индексации, canonical на статью.
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${BASE}/ru/kb/a/${article.ref}`);
  // То же при печати: правила @media print оболочку и кнопку печати не показывают.
  await page.emulateMedia({ media: 'print' });
  await expect(print.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
  await expect(page.getByTestId('print-button')).toBeHidden();
  // Прежний slug ведёт на действующий адрес печати (308), неверный номер: 404.
  const moved = await page.request.get(`/ru/kb/a/${article.number}/print`, { maxRedirects: 0 });
  expect(moved.status()).toBe(308);
  expect(moved.headers().location).toBe(`/ru/kb/a/${article.ref}/print`);
  expect((await page.request.get(`/ru/kb/a/999999999/print`, { maxRedirects: 0 })).status()).toBe(404);
  // Со страницы статьи на печать ведёт ссылка.
  await page.emulateMedia({ media: 'screen' });
  await page.goto(`/ru/kb/a/${article.ref}`);
  await expect(page.getByRole('link', { name: 'Версия для печати' })).toHaveAttribute('href', `/ru/kb/a/${article.ref}/print`);
});

test('collapsed blocks are expanded in print', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Свёрнутые ${mark}` });
  const article = await kbArticle({ title: `Свёрнутый блок ${mark}`, section, blocks: [paragraph(`Начало ${mark}`), details(`Подробнее ${mark}`, `Скрытый текст ${mark}`)] });
  // На странице статьи блок свёрнут, на странице печати раскрыт.
  await page.goto(`/ru/kb/a/${article.ref}`);
  await expect(page.getByText(`Скрытый текст ${mark}`)).toBeHidden();
  await page.goto(`/ru/kb/a/${article.ref}/print`);
  await expect(page.getByText(`Скрытый текст ${mark}`)).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText(`Скрытый текст ${mark}`)).toBeVisible();
});

test('print page of a client article requires sign-in', async ({ page, browser }) => {
  const mark = runMark();
  const section = await kbSection('clients', { ru: `Клиентская печать ${mark}` });
  const article = await kbArticle({ title: `Клиентская для печати ${mark}`, section, space: 'clients' });
  // Открытая зона: клиентская статья неотличима от несуществующей.
  const open = await page.request.get(`/ru/kb/a/${article.ref}/print`, { maxRedirects: 0 });
  expect(open.status()).toBe(404);
  expect(await open.text()).not.toContain(article.title);
  // Кабинет без входа: на вход с возвратом на печать.
  const path = `/ru/help/a/${article.ref}/print`;
  const guest = await page.request.get(path, { maxRedirects: 0 });
  expect(guest.status()).toBe(307);
  expect(guest.headers().location).toBe(`/ru/login?next=${encodeURIComponent(path)}`);
  // После входа клиент печатает статью: адрес статьи кабинета, без шапки кабинета и комментариев.
  const context = await browser.newContext({ storageState: CLIENT_STATE, baseURL: BASE });
  const client = await context.newPage();
  expect((await client.goto(path))?.status()).toBe(200);
  const print = client.getByTestId('print-article');
  await expect(print.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
  await expect(print.getByTestId('print-address')).toHaveText(`${BASE}/ru/help/a/${article.ref}`);
  await expect(client.getByRole('banner')).toHaveCount(0);
  await expect(client.getByTestId('article-comments')).toHaveCount(0);
  await expect(client.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await client.goto(`/ru/help/a/${article.ref}`);
  await expect(client.getByRole('link', { name: 'Версия для печати' })).toHaveAttribute('href', path);
  await context.close();
});

test('print of a machine translation keeps the machine and outdated notes with the address of the original', async ({ page }) => {
  // Проход исправлений K3 и K4, находка U-M7 (KB-64): на бумаге видно, что перевод машинный, и где оригинал.
  const mark = runMark();
  const article = await kbArticle({ title: `Машинный перевод ${mark}`, section: await kbSection('help', { ru: `Перевод ${mark}` }), copies: { ru: `Машинный перевод ${mark}`, uz: `Mashina tarjimasi ${mark}` } });
  await dbRows(`update hdk_published set is_machine = true, is_outdated = true where article_id = $1 and locale = 'uz'`, [article.articleId]);
  const slug = (await dbRows<{ slug: string }>(`select slug from hdk_published where article_id = $1 and locale = 'uz'`, [article.articleId]))[0]!.slug;
  await page.goto(`/uz/kb/a/${article.number}-${slug}/print`);
  const print = page.getByTestId('print-article');
  await expect(print).toContainText('Mashina tarjimasi.');
  await expect(print).toContainText('Tarjima asl nusxadan orqada qolishi mumkin.');
  await expect(print).toContainText(`${BASE}/ru/kb/a/${article.number}`);
});
