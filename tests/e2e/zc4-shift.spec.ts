import { expect, test } from '@playwright/test';
import { noSideScroll, seriousViolations } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('admin') });
test('ZC4. Сохранение личной темы, две недели наблюдения и удаление', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const name = 'Задержка отгрузки ' + Date.now();
  await page.goto('/ru/agent/queues/shift');
  await page.getByLabel('Название темы').fill(name);
  await page.getByLabel('Фразы для поиска').fill('задержка отгрузки, долгий обмен');
  await page.getByRole('button', { name: 'Отслеживать' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('Предыдущие 7 дней', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Лимиты автоматического назначения' })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 840 });
    if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/zc4-shift-${width}.png` });
    expect(await noSideScroll(page)).toBe(true);
  }
  await page.getByRole('button', { name: 'Убрать тему' }).click();
  await expect(page.getByRole('link', { name })).toHaveCount(0);
});
