import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';

test.use({ storageState: CLIENT_STATE });

test('справка кабинета: поиск, клавиатура и обращение при пустой выдаче', async ({ page }) => {
  const title = 'Как проверить заказ';
  const question = 'Заказ + склад';
  const card = { number: 40001, slug: 'order', locale: 'ru', title, summary: 'Проверка заказа', type: 'solution', section: 'Заказы' };
  // Пустая база тоже подходит: подсказки и выдача детерминированы, права на реальные статьи проверяет kb-help.
  await page.route('**/api/kb/search?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('zone')).toBe('portal');
    const items = params.get('q') === question ? [card] : [];
    await route.fulfill({ json: params.get('mode') === 'suggest' ? { items } : { articles: items, logId: null, answer: false } });
  });
  await page.goto('/ru/help');
  const search = page.getByRole('combobox', { name: 'Поиск по справке' });
  await search.fill('я');
  await search.press('Enter');
  await expect(search).toHaveAttribute('aria-invalid', 'true');
  await search.fill(question);
  await expect(page.getByRole('option', { name: title })).toBeVisible();
  await search.press('ArrowDown');
  await expect(page.getByRole('option', { selected: true })).toContainText(title);
  await search.press('Escape');
  await expect(search).toHaveValue(question);
  await expect(search).toHaveAttribute('aria-expanded', 'false');
  await search.press('Enter');
  const results = page.getByTestId('kb-search-articles');
  await expect(results.getByRole('link')).toHaveAttribute('href', '/ru/help/a/40001-order');
  await expect(page.getByTestId('kb-answer-none')).toHaveCount(0);
  await expect(page.getByTestId('kb-search-status')).toContainText('1');
  await page.locator('[data-search-clear]').click();
  await expect(search).toBeFocused();
  await search.fill('Нет документов');
  await search.press('Enter');
  await expect(page.getByTestId('kb-search-empty')).toBeVisible();
  await expect(page.getByTestId('kb-search-ask').getByRole('link')).toHaveAttribute('href', '/ru/tickets/new?' + new URLSearchParams({ q: 'Нет документов' }));
  await page.getByRole('link', { name: 'Все разделы справки' }).click();
  await expect(page).toHaveURL('/ru/help');
});
