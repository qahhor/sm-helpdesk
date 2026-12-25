import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { kbArticle, kbSection, runMark } from './helpers/kb-reader';

test.use({ storageState: CLIENT_STATE });

test('читатель скачивает раздел через кабинет только с доступными ему статьями', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'один проход через фоновую очередь');
  test.setTimeout(120_000);
  const mark = runMark();
  const section = await kbSection('help', { ru: `Продажи ${mark}` });
  const visible = await kbArticle({ title: `Порядок продаж ${mark}`, section, audience: 'clients' });
  const hidden = await kbArticle({ title: `Контроль сотрудника ${mark}`, section, audience: 'internal' });
  await page.goto(`/ru/help/s/${section.ref}`);
  await page.getByLabel('Формат файла').selectOption('markdown');
  await page.getByRole('button', { name: 'Подготовить файл' }).click();
  // Фокус остаётся на кнопке, пока файл готовится (HDK2, У23).
  await expect(page.getByRole('button', { name: 'Подготовить файл' })).toBeFocused();
  const link = page.getByRole('link', { name: 'Скачать файл' });
  await expect(link).toBeVisible({ timeout: 90_000 });
  const response = await page.request.get((await link.getAttribute('href'))!);
  expect(response.headers()['content-disposition']).toContain('attachment');
  const text = await response.text();
  expect(text).toContain(visible.title);
  expect(text).not.toContain(hidden.title);
});
