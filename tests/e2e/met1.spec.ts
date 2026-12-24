import { test, expect } from '@playwright/test';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('admin') });

test('MET1: руководитель открывает детали, меняет срез и переходит к материалам', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/ru/agent/metrics');
  const main = page.getByRole('main');
  await expect(main.locator('[data-review-live]')).toBeVisible();
  await main.getByRole('link', {name:'7 дней',exact:true}).click();
  await expect(page).toHaveURL(/period=7/);
  await main.locator('summary').filter({hasText:'Фильтры'}).click();
  await main.locator('#metrics-from').fill('2020-01-01');
  await main.locator('#metrics-to').fill('2020-01-07');
  await expect(main.locator('#metrics-period')).toHaveValue('custom');
  await main.locator('form[data-period-form] button[type=submit]').click();
  await expect(main.getByRole('heading',{name:'За этот период обращений нет'})).toBeVisible();
  await expect(main.locator('[data-review-live]')).toBeVisible();
  await main.locator('[data-review-live] a').first().click();
  await expect(page).toHaveURL(/live=unassigned/);
  await expect(main.locator('#review-details')).toBeVisible();
  await main.locator('[data-review-compare]').click();
  await expect(page).toHaveURL(/period=custom/);
  await expect(main.locator('[data-review-previous]')).toBeVisible();
  await main.locator('#review-groups a[href*="by=channel"]').first().click();
  await expect(page).toHaveURL(/by=channel/);
  await expect(page).toHaveURL(/period=custom/);
  for (const section of ['documents', 'api', 'releases']) {
    await main.locator('[data-review-nav] a[data-report="' + section + '"]').click();
    await expect(main.locator('[data-content-report="' + section + '"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  await main.locator('[data-review-nav] a[data-report="documents"]').click();
  await main.locator('select[name="type"]').selectOption('regulation');
  await main.locator('form:has(select[name="type"]) button[type="submit"]').click();
  await expect(page).toHaveURL(/type=regulation/);
  await main.locator('a[href*="tab=rules"]').first().click();
  await expect(main.locator('[data-content-report="documents"]')).toContainText('Регламенты по обращениям');
  expect(errors).toEqual([]);
});

test('MET1: обычному сотруднику недоступна сводка по всем очередям и отчёт выпуска', async ({ browser }) => {
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  try {
    const page = await context.newPage();
    await page.goto('/ru/agent/metrics?live=waiting');
    await expect(page.locator('[data-review-live]')).toHaveCount(0);
    await expect(page.locator('[data-report="releases"]')).toHaveCount(0);
    await page.goto('/ru/agent/metrics/releases');
    await expect(page.locator('[data-content-report]')).toHaveCount(0);
  } finally {
    await context.close();
  }
});
