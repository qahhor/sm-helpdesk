import { expect, test } from '@playwright/test';
import { withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';
import { kbArticle, kbSection, paragraph } from './helpers/kb-reader';

// Строка поиска справки с клавиатуры (проход исправлений K3 и K4, находки U-I2, U-M2 и U-M6; образец combobox WAI-ARIA
// APG): первый Escape только закрывает подсказки и не стирает запрос, стрелка вниз открывает их снова, Enter открывает
// выбранную статью. После нового запроса со страницы поиска фокус остаётся в поле. Две строки поиска на главной справки
// различимы как ориентиры.

const letters = () => Array.from({ length: 7 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');

test('короткий запрос объясняет ограничение и сохраняет ввод для исправления', async ({ page }) => {
  await page.goto('/ru/kb');
  const form = page.getByTestId('reader-hero').getByTestId('kb-search-box');
  const input = form.getByRole('combobox');
  await input.fill(' я ');
  await form.getByRole('button', { name: 'Найти' }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveAccessibleDescription('Введите хотя бы 2 символа.');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveValue(' я ');
  await input.fill('заказ');
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/ru\/kb\/search\?q=/);
});

test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'narrow', 'открытая справка проверяется на телефоне и ноутбуке');
});

test('keyboard: Escape keeps the query, ArrowDown reopens the suggestions, Enter opens the article', async ({ page }) => {
  test.setTimeout(90_000);
  const mark = letters();
  const article = await kbArticle({ title: `Закрытие кассовой смены ${mark}`, section: await kbSection('help', { ru: `Касса ${mark}` }), blocks: [paragraph(`Смена ${mark} закрывается в разделе Касса.`)] });
  await dbRows(`insert into pgboss.job (name, data, policy, singleton_key) values ('kb.index', $1::jsonb, 'stately', $2) on conflict do nothing`, [
    JSON.stringify({ articleId: article.articleId }),
    article.articleId,
  ]);
  await expect.poll(async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdk_search_documents where ref_id = $1`, [article.articleId]))[0]!.n, { timeout: 30_000 }).toBeGreaterThan(0);
  await withOwnAddress(page);
  await page.goto('/ru/kb');
  const hero = page.getByTestId('reader-hero');
  const box = hero.getByRole('combobox', { name: 'Поиск по справке' });
  const text = `кассовой смены ${mark}`;
  await box.fill(text);
  const option = hero.getByRole('option', { name: article.title });
  await expect(option).toBeVisible();

  await box.press('Escape');
  await expect(hero.getByRole('listbox')).toBeHidden();
  await expect(box).toHaveValue(text);

  await box.press('ArrowDown');
  await expect(option).toBeVisible();
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await box.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
});

test('a new query from the search page keeps the focus in the field; the two search landmarks of the help home differ', async ({ page }) => {
  await withOwnAddress(page);
  await page.goto(`/ru/kb/search?${new URLSearchParams({ q: `${letters()} ${letters()}` })}`);
  const box = page.getByRole('banner').getByRole('combobox', { name: 'Поиск по справке' });
  const next = `${letters()} ${letters()}`;
  await box.fill(next);
  await box.press('Enter');
  await expect(page).toHaveURL(new RegExp(`q=${next.replace(' ', '\\+')}`));
  await expect(page.getByTestId('kb-search-results')).toHaveAttribute('data-state', 'done');
  await expect(box).toBeFocused();
  await expect(box).toHaveValue(next);

  // Главная: строка поиска только в теле (макет 18.9), строка шапки скрыта; ориентир "поиск" один (план KB1, решение 7).
  await page.goto('/ru/kb');
  await expect(page.getByRole('search')).toHaveCount(1);
  await expect(page.getByRole('banner').getByRole('combobox', { name: 'Поиск по справке' })).toBeHidden();
  await expect(page.getByTestId('reader-hero').getByRole('combobox', { name: 'Поиск по справке' })).toBeVisible();
});

test('кнопка "Очистить поле" стирает запрос и возвращает фокус в поле (U2-6, решение 0389)', async ({ page }) => {
  await page.goto('/ru/kb');
  const form = page.getByTestId('reader-hero').getByTestId('kb-search-box');
  const input = form.getByRole('combobox');
  const clear = form.getByRole('button', { name: 'Очистить поле' });
  await expect(clear).toHaveCount(0);
  await input.fill('касса');
  await clear.click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await expect(clear).toHaveCount(0);
});

test('найденное отбирается по разделу чипами без нового запроса (U2-6, решение 0389)', async ({ page }) => {
  test.setTimeout(90_000);
  const mark = letters();
  const first = await kbArticle({ title: `Смена кассы ${mark}`, section: await kbSection('help', { ru: `Касса ${mark}` }), blocks: [paragraph(`Отбор ${mark} в кассе.`)] });
  const second = await kbArticle({ title: `Остатки склада ${mark}`, section: await kbSection('help', { ru: `Склад ${mark}` }), blocks: [paragraph(`Отбор ${mark} на складе.`)] });
  for (const article of [first, second]) {
    await dbRows(`insert into pgboss.job (name, data, policy, singleton_key) values ('kb.index', $1::jsonb, 'stately', $2) on conflict do nothing`, [
      JSON.stringify({ articleId: article.articleId }),
      article.articleId,
    ]);
    await expect.poll(async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdk_search_documents where ref_id = $1`, [article.articleId]))[0]!.n, { timeout: 30_000 }).toBeGreaterThan(0);
  }
  await withOwnAddress(page);
  await page.goto(`/ru/kb/search?${new URLSearchParams({ q: mark })}`);
  await expect(page.getByTestId('kb-search-results')).toHaveAttribute('data-state', 'done');
  const chips = page.getByRole('group', { name: 'Раздел' });
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: first.title })).toBeVisible();
  await expect(main.getByRole('link', { name: second.title })).toBeVisible();
  await chips.getByRole('button', { name: `Склад ${mark}` }).click();
  await expect(chips.getByRole('button', { name: `Склад ${mark}` })).toHaveAttribute('aria-pressed', 'true');
  await expect(main.getByRole('link', { name: first.title })).toHaveCount(0);
  await expect(main.getByRole('link', { name: second.title })).toBeVisible();
  await chips.getByRole('button', { name: 'Все разделы' }).click();
  await expect(main.getByRole('link', { name: first.title })).toBeVisible();
});
