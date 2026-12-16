import { expect, test } from '@playwright/test';
import { clientTicket, headerMenu, main } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';
import { NOTICE_TIMEOUT, openSettledTicket, ticketAction } from './helpers/ticket-page';

// Линия "Продажи" (EXT1-5, решение 0348): первая линия передаёт обращение в продажи с пояснением и дальше только
// читает его; Customer Care видит очередь "Продажи" и передаёт обращение обратно поддержке. Срок продаж на экране
// настроек у администратора.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l1') });

test('передача в продажи и обратно: пояснение, очередь "Продажи" у care, первая линия только читает', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Сколько стоит модуль склада ${Date.now()}`);
  await openSettledTicket(page, number);
  await (await headerMenu(page, 'more')).getByRole('button', { name: 'Передать в продажи' }).click();
  const dialog = page.getByRole('dialog', { name: 'Передать в продажи' });
  const submit = dialog.getByRole('button', { name: 'Передать', exact: true });
  // Пустое пояснение объясняет браузер у поля (HDT2, И24).
  await submit.click();
  await expect(dialog.getByLabel('Пояснение для продаж')).toBeFocused();
  await dialog.getByLabel('Пояснение для продаж').fill('Клиент спрашивает цену модуля склада');
  await ticketAction(page, number, () => submit.click());
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение передано в продажи' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(main(page).locator('[data-event="queue"]')).toContainText('передано в продажи. Клиент спрашивает цену');
  const details = page.getByRole('complementary', { name: 'Сведения об обращении' });
  await expect(details.locator('dt:text-is("Линия") + dd')).toHaveText('Продажи');
  // Обращение продаж первая линия не ведёт: ни "Взять себе", ни ответа.
  await expect(main(page).getByRole('button', { name: 'Взять себе' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: /Ответ/ })).toHaveCount(0);

  const care = await browser.newContext({ storageState: storageStateOf('care') });
  const carePage = await care.newPage();
  await carePage.goto('/ru/agent/queues?queue=sales');
  await expect(carePage.getByRole('main')).toContainText(`SUP-${number}`);
  await openSettledTicket(carePage, number);
  await (await headerMenu(carePage, 'more')).getByRole('button', { name: 'Передать поддержке' }).click();
  const back = carePage.getByRole('dialog', { name: 'Передать поддержке' });
  await back.getByLabel('Пояснение для первой линии').fill('Клиент купил, нужна настройка');
  await ticketAction(carePage, number, () => back.getByRole('button', { name: 'Передать', exact: true }).click());
  await expect(carePage.getByRole('main').getByRole('status').filter({ hasText: 'Обращение передано поддержке' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await care.close();
});

test('первая линия не видит очередь "Продажи"; администратор задаёт срок первого ответа продаж', async ({ page, browser }) => {
  await page.goto('/ru/agent/queues');
  await expect(page.getByRole('link', { name: /^Продажи/ })).toHaveCount(0);

  const admin = await browser.newContext({ storageState: storageStateOf('admin') });
  const adminPage = await admin.newPage();
  await adminPage.goto('/ru/agent/settings/sla');
  const field = adminPage.getByLabel('Минут, от 1 до 480');
  await expect(field).toHaveValue(/^\d+$/);
  await expect(adminPage.getByRole('region', { name: 'Первый ответ продаж' }).or(adminPage.locator('section[aria-labelledby="sla-sales"]'))).toContainText('По умолчанию 15 мин.');
  await admin.close();
});
