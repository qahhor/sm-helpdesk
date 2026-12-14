import { expect, test } from '@playwright/test';
import { clientTicket } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';
import { openSettledTicket } from './helpers/ticket-page';

// CR-21 разбора Crisp (решение 0527): поле ответа сотрудника разворачивается и сворачивается, выбор помнит браузер.
// Обычное поле растёт по тексту до предела и дальше прокручивается. На телефоне кнопки нет (поле прилипает к низу).

test.use({ storageState: storageStateOf('l1') });

test('развернуть и свернуть поле ответа; выбор переживает перезагрузку', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'кнопка только от 1024 px');
  const number = await clientTicket(browser, `Высота поля ${Date.now()}`);
  await openSettledTicket(page, number);
  const field = page.locator('#composer-body');
  const toggle = page.getByRole('button', { name: 'Развернуть поле' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  // Длинный текст: обычное поле не растёт бесконечно, а прокручивается.
  await field.fill(Array.from({ length: 40 }, (_, i) => `Строка ${i + 1}`).join('\n'));
  const normal = await field.evaluate((el) => ({ height: el.clientHeight, scroll: el.scrollHeight }));
  expect(normal.scroll).toBeGreaterThan(normal.height);
  await field.fill('');
  await toggle.click();
  const collapse = page.getByRole('button', { name: 'Свернуть поле' });
  await expect(collapse).toHaveAttribute('aria-pressed', 'true');
  await expect(field).toHaveAttribute('data-tall', '');
  const tall = await field.evaluate((el) => el.clientHeight);
  expect(tall).toBeGreaterThanOrEqual(350);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Свернуть поле' })).toBeVisible();
  await page.getByRole('button', { name: 'Свернуть поле' }).click();
  await expect(page.getByRole('button', { name: 'Развернуть поле' })).toHaveAttribute('aria-pressed', 'false');
  await expect(field).not.toHaveAttribute('data-tall', '');
});

test('на телефоне кнопки высоты поля нет', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'проверка телефона');
  const number = await clientTicket(browser, `Высота поля телефон ${Date.now()}`);
  await openSettledTicket(page, number);
  await expect(page.locator('#composer-body')).toBeAttached();
  await expect(page.locator('[data-composer-size]')).toBeHidden();
});
