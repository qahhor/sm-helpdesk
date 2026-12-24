import { randomInt } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('product') });

test('продуктовая команда публикует сохранённый релиз и посетитель читает его без входа', async ({ page, browser, baseURL }) => {
  const version = `89.${randomInt(1000)}.${randomInt(10000)}`;
  const title = `Оформление заказа в версии ${version}`;
  const item = 'В новом заказе можно выбрать склад.';
  await page.goto('/ru/agent/releases');
  const query = page.locator('#release-q');
  await query.fill(version);
  await query.press('Enter');
  await expect(page).toHaveURL(/q=/);
  await page.getByRole('link', { name: 'Создать релиз' }).click();
  await page.getByLabel('Версия Smartup').fill(version);
  await page.getByLabel('Дата выпуска').fill('2026-12-03');
  await page.getByLabel('Аудитория').selectOption('public');
  await page.getByLabel('Заголовок (RU)').fill(title);
  await page.getByRole('button', { name: 'Добавить пункт' }).click();
  await page.getByLabel('Текст пункта (RU)').fill(item);
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  const publish = page.getByRole('button', { name: 'Опубликовать сохранённую версию' });
  await expect(publish).toBeVisible();
  const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const publicPage = await visitor.newPage();
    await publicPage.goto(`/ru/releases/${version}`);
    await expect(publicPage.getByText(title, { exact: true })).toHaveCount(0);
    await publish.click();
    await expect(page.getByText('Релиз опубликован.', { exact: true })).toBeVisible();
    const response = await publicPage.reload();
    expect(response?.ok()).toBe(true);
    expect(response?.headers()['content-security-policy']).toBeTruthy();
    await expect(publicPage.getByRole('heading', { name: title })).toBeVisible();
    await expect(publicPage.getByText(item, { exact: true })).toBeVisible();
    await page.getByTestId('release-back').click();
    await expect(query).toHaveValue(version);
    const row = page.locator('[data-release-version="' + version + '"]');
    await expect(row).toContainText(title);
    await expect(row).toContainText('Опубликован');
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await visitor.close();
  }
});
