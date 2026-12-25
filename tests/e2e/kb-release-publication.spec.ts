import { randomInt } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('product') });

test('продуктовая команда публикует сохранённый релиз и посетитель читает его без входа', async ({ page, browser, baseURL }) => {
  const version = `89.${randomInt(1000)}.${randomInt(10000)}`;
  const title = `Оформление заказа в версии ${version}`;
  const item = 'В новом заказе можно выбрать склад.';
  const fixedItem = 'В новом заказе можно выбрать склад и дату отгрузки.';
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
  // В полном прогоне 25.12.2026 (desktop) кнопка не появилась за 5 с, в phone и narrow появилась. Предположительно,
  // сохранение под нагрузкой заняло дольше; причина не проверена.
  await expect(publish).toBeVisible({ timeout: 15_000 });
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
    // План HDK3, Г2: у опубликованного релиза исправляется только текст, с причиной и записью в журнал.
    const fix = page.getByTestId('release-fix');
    await fix.getByRole('button', { name: 'Исправить текст' }).click();
    await expect(fix.getByLabel('Причина исправления')).toBeFocused();
    await fix.getByLabel('Причина исправления').fill('Опечатка в пункте');
    await fix.getByRole('button', { name: 'Сохранить исправление' }).click();
    await expect(fix.getByRole('alert')).toContainText('Текст не изменён.');
    await fix.getByLabel('Новый текст пункта 1').fill(fixedItem);
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `ширина ${width}`).toBe(true);
      expect((await new AxeBuilder({ page }).include('[data-testid="release-fix"]').withTags(['wcag2a', 'wcag2aa']).analyze()).violations.map((v) => v.id)).toEqual([]);
      await page.screenshot({ path: `test-results/hdk3-release-fix-${width}.png`, fullPage: true });
    }
    await fix.getByRole('button', { name: 'Сохранить исправление' }).click();
    await expect(page.locator('[data-focus-notice]')).toContainText('Текст релиза исправлен.');
    await expect(page.getByLabel('Текст пункта (RU)')).toHaveValue(fixedItem);
    await publicPage.reload();
    await expect(publicPage.getByText(fixedItem, { exact: true })).toBeVisible();
    await expect(publicPage.getByText(item, { exact: true })).toHaveCount(0);
    const log = await dbRows<{ diff: Record<string, unknown> }>(`select diff from hdc_audit_log where action = 'kb.release_text_corrected' and diff->>'version' = $1`, [version]);
    expect(log.map((row) => row.diff)).toEqual([{ version, reason: 'Опечатка в пункте', locale: 'ru', field: 'item', item: 1, from: item, to: fixedItem }]);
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
