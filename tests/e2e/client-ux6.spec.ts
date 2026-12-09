import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { createClientTicket } from './helpers/tickets';

// Кабинет клиента, UX6 (аудит удобства 06.12.2026, решение 0319): форма ответа показывает отправку и не отправляется
// дважды (К5); у пустого результата фильтра есть путь назад (К6).

test.use({ storageState: CLIENT_STATE });

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === 'narrow', 'кабинет клиента проверяется на телефоне и ноутбуке');
});

test('ответ клиента: во время отправки статус словами и занятая кнопка, после ответа сервера кнопка снова доступна (К5)', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Ответ с медленной отправкой');
  await page.goto(`/ru/tickets/SUP-${number}`);
  await expect(page.locator('form[data-ready]').last()).toBeAttached();
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/ru/tickets/SUP-${number}`, async (route) => {
    if (route.request().method() === 'POST') await paused;
    await route.continue();
  });
  await page.getByLabel('Ответ').fill('Проверка отправки ответа');
  const send = page.getByRole('button', { name: 'Отправить', exact: true });
  await send.click();
  try {
    await expect(page.getByText('Отправляем ответ...')).toBeVisible();
    await expect(send).toBeDisabled();
    await expect(send).toHaveAttribute('aria-busy', 'true');
  } finally {
    release();
  }
  await expect(page.getByText('Проверка отправки ответа').first()).toBeVisible();
  await expect(page.getByText('Отправляем ответ...')).toHaveCount(0);
});

test('пустой результат фильтра предлагает сбросить фильтры (К6)', async ({ page }) => {
  await page.goto('/ru/tickets?q=zzqqxx-nothing-here');
  await expect(page.getByText('Ничего не нашлось')).toBeVisible();
  const reset = page.getByRole('link', { name: 'Сбросить фильтры' });
  await expect(reset).toHaveAttribute('href', '/ru/tickets');
  await reset.click();
  await expect(page).toHaveURL(/\/ru\/tickets$/);
});
