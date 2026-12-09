import { expect, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';

// Рабочее место, UX6 (аудит удобства 06.12.2026, П3 и П4; решение 0319). Заготовка загрузки (loading.tsx) у очереди
// и обращения снова отложена: с ней переходы и действия на странице обращения не доходили до конца. Тест держит
// то, что должно остаться при любой её будущей версии: код 404 у несуществующего обращения и клавиши страницы сразу
// после отметки готовности.

test.use({ storageState: storageStateOf('l1') });

test('несуществующее обращение отвечает кодом 404', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'ответ сервера одинаков на всех ширинах');
  const response = await page.goto('/ru/agent/tickets/SUP-99999999');
  expect(response?.status()).toBe(404);
});

test('после перехода из очереди в обращение клавиша страницы действует сразу после отметки готовности', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'клавиши рабочего места проверяются на компьютере');
  await page.goto('/ru/agent/queues?queue=all');
  await expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);
  const first = page.getByRole('main').getByRole('link', { name: /SUP-\d+/ }).first();
  test.skip((await first.count()) === 0, 'в очереди нет обращений');
  await first.click();
  await expect(page).toHaveURL(/\/ru\/agent\/tickets\/SUP-\d+/);
  await expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);
  // Клавиша "r" страницы ставит фокус в поле ответа.
  await page.keyboard.press('r');
  await expect(page.getByLabel('Текст ответа')).toBeFocused();
});
