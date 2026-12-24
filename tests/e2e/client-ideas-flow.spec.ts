import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';

test.use({ storageState: CLIENT_STATE });

test('Доска идей сохраняет поиск и модуль при переходе и позволяет начать предложение', async ({ page }) => {
  const query = 'Тест идей ' + Date.now().toString(36);
  await page.goto('/ru/ideas');
  const filter = page.locator('#ideas-module');
  const [id] = await filter.selectOption({ index: 1 });
  await page.locator('#ideas-q').fill(query);
  await page.getByRole('search', { name: 'Поиск по заголовку' }).getByRole('button', { name: 'Найти' }).click();
  await expect(page.getByTestId('ideas-empty')).toBeVisible();
  await page.getByTestId('ideas-tabs').getByText('Новые').click();
  await expect(page).toHaveURL(/tab=new/);
  await expect(filter).toHaveValue(id!);
  await expect(page.locator('#ideas-q')).toHaveValue(query);
  await page.getByTestId('ideas-empty').getByRole('link', { name: 'Предложить идею' }).click();
  await expect(page.locator('form[data-ready] #idea-title')).toHaveValue(query);
  await expect(page.locator('#idea-module')).toHaveValue(id!);
  await page.goBack();
  await page.getByRole('link', { name: 'Сбросить фильтры' }).click();
  await expect(page.locator('#ideas-q')).toHaveValue('');
  await expect(filter).toHaveValue('');
  await expect(page.getByTestId('ideas-tabs').getByText('Новые')).toHaveAttribute('aria-current', 'page');
});

test('Похожие идеи отличают недоступность поиска от отсутствия совпадений и сохраняют черновик', async ({ page }) => {
  await page.route('**/api/ideas/similar?**', (route) => route.fulfill({ status: 503 }));
  await page.goto('/ru/ideas/new');
  const input = page.locator('form[data-ready] #idea-title');
  await input.fill('Заказы по складам');
  const panel = page.getByTestId('similar-ideas');
  await expect(panel).toContainText('Не удалось проверить');
  await page.route('**/api/ideas/similar?**', (route) => route.fulfill({ json: { items: [] } }));
  await input.fill('Заказы по разным складам');
  await expect(panel).toContainText('Совпадений не найдено');
  await page.goto('/ru/ideas/new?q=other');
  await expect(input).toHaveValue('Заказы по разным складам');
});

test('Первое изображение идеи загружается один раз, ошибка видна до удаления файла', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/uploads/presign', async (route) => {
    requests++;
    expect(route.request().postDataJSON()).toMatchObject({ fileName: 'sample.png', purpose: 'idea' });
    await route.fulfill({ status: 400, json: { code: 'file_not_allowed' } });
  });
  await page.goto('/ru/ideas/new');
  const form = page.locator('form[data-ready]');
  const submit = form.getByRole('button', { name: 'Отправить идею' });
  await form.locator('input[type=file]').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from('invalid') });
  await expect(form.getByText('Удалите незагруженные файлы', { exact: false })).toBeVisible();
  await expect(submit).toBeDisabled();
  await form.getByRole('button', { name: 'Убрать файл sample.png' }).click();
  await expect(submit).toBeEnabled();
  expect(requests).toBe(1);
});
