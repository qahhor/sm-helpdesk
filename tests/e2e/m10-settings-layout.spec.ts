import { expect, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('admin') });

test('staff records fit a phone and keep the manage action visible', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/ru/agent/settings/staff');
  await expect(page.getByRole('table').first().getByRole('columnheader').first()).toBeAttached();
  const row = page.locator('tbody tr').filter({ has: page.getByRole('button') }).first();
  await expect(row.getByRole('button')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect((await row.locator('td').nth(1).boundingBox())!.width).toBeGreaterThan(200);
});

test('SLA overview leads to every priority and save actions identify their target', async ({ page }) => {
  await page.goto('/ru/agent/settings/sla');
  // Срок первого ответа в сводке с единицей, как срок решения (решение 0255).
  await expect(page.locator('#summary-p1 dd').first()).toHaveText(/^\d+ мин$/);
  // Четыре приоритета в одной форме с одной кнопкой (план UX3, решение 0316): ссылка сводки ведёт к полю приоритета.
  for (const priority of ['p1', 'p2', 'p3', 'p4']) {
    await page.getByRole('link', { name: priority.toUpperCase(), exact: true }).click();
    await expect(page.locator('#fr-' + priority)).toBeFocused();
  }
  await expect(page.getByRole('form', { name: 'Сроки по приоритетам' }).getByRole('button', { name: 'Сохранить сроки' })).toBeVisible();
  const labels = await page.locator('main form button[type="submit"]').allTextContents();
  expect(new Set(labels).size).toBe(labels.length);
});
