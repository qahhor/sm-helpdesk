import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';

// "Настройки > Каналы" по вкладкам видов каналов (план U1, решение 8, шаг U1-5; решение 0305): вкладка в адресе
// (?tab=), на вкладке только её содержимое и одна полоса "Сохранить" у формы; ссылка из бота (?group=) и шестерёнка
// сотрудника поддержки открывают группы. Права и серверные действия прежние.

const main = (page: Page) => page.getByRole('main');
const tabs = (page: Page) => main(page).getByRole('navigation', { name: 'Виды каналов' });

test.describe('администратор', () => {
  test.use({ storageState: storageStateOf('admin') });

  test('U1-5: вкладки каналов, на вкладке только её содержимое, у записи разговоров одна полоса "Сохранить"', async ({ page }) => {
    await page.goto('/ru/agent/settings/channels');
    await expect(tabs(page).getByRole('link')).toHaveText(['Все каналы', 'Telegram-бот', 'Группы Telegram', 'WhatsApp', 'Чат на сайте', 'Телефония', 'Запись разговоров']);
    await expect(tabs(page).getByRole('link', { name: 'Все каналы' })).toHaveAttribute('aria-current', 'page');
    await expect(main(page).locator('[data-telegram-connect], [data-telegram-groups], [data-whatsapp-section], [data-telephony-section], [data-recording-section], [data-site-chat-connect]')).toHaveCount(0);

    await tabs(page).getByRole('link', { name: 'Telegram-бот' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/settings\/channels\?tab=telegram$/);
    await expect(main(page).locator('[data-telegram-connect]')).toBeVisible();

    await tabs(page).getByRole('link', { name: 'Телефония' }).click();
    await expect(page).toHaveURL(/\?tab=telephony$/);
    await expect(tabs(page).getByRole('link', { name: 'Телефония' })).toHaveAttribute('aria-current', 'page');
    await expect(main(page).locator('[data-telephony-section]')).toBeVisible();
    await expect(main(page).locator('[data-recording-section]')).toHaveCount(0);

    await tabs(page).getByRole('link', { name: 'Запись разговоров' }).click();
    await expect(page).toHaveURL(/\?tab=recording$/);
    const recording = main(page).locator('[data-recording-section]');
    await expect(recording).toBeVisible();
    // Одна кнопка сохранения на вкладке: в закреплённой полосе под формой.
    await expect(main(page).getByRole('button', { name: 'Сохранить', exact: true })).toHaveCount(1);
    await expect(recording.getByRole('button', { name: 'Сохранить', exact: true })).toBeVisible();
    const axe = await new AxeBuilder({ page }).include('main').analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  });

  test('U1-5: ссылка из бота с группой открывает вкладку групп', async ({ page }) => {
    await page.goto('/ru/agent/settings/channels?group=00000000-0000-4000-8000-000000000000#groups');
    await expect(tabs(page).getByRole('link', { name: 'Группы Telegram' })).toHaveAttribute('aria-current', 'page');
    await expect(main(page).locator('[data-telegram-groups]')).toBeVisible();
    await expect(main(page).locator('[data-channel-account]')).toHaveCount(0);
  });
});

test.describe('сотрудник поддержки', () => {
  test.use({ storageState: storageStateOf('care') });

  test('U1-5: сотрудник поддержки видит только группы, без полосы вкладок', async ({ page }) => {
    await page.goto('/ru/agent/settings/channels?tab=telephony');
    await expect(main(page).locator('[data-telegram-groups]')).toBeVisible();
    await expect(tabs(page)).toHaveCount(0);
    await expect(main(page).locator('[data-telephony-section]')).toHaveCount(0);
  });
});

test('UX9: тестовый канал находится по имени, отбор сохраняется после переименования и отмены отключения', async ({ browser }) => {
  const context = await browser.newContext({ storageState: storageStateOf('admin'), viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    const name = 'UX9-' + Date.now();
    const area = main(page);
    await page.goto('/ru/agent/settings/channels');
    await area.locator('#test-channel-name').fill(name);
    await area.locator('[data-create-test-channel] button[type=submit]').click();
    await expect(area.locator('[data-test-channel-created]')).toBeVisible();
    await area.locator('#list-q').fill(name);
    await expect(page).toHaveURL(new RegExp('find=' + name));
    await area.locator('#channel-kind').selectOption('test');
    await area.locator('[data-channel-search] button[type=submit]').click();
    await expect(page).toHaveURL(/kind=test/);
    const rows = area.locator('[data-channel-account]');
    await expect(rows).toHaveCount(1);
    await rows.getByRole('button', { name: 'Переименовать канал ' + name }).click();
    await area.locator('#channel-rename').fill(name + ' A');
    await area.locator('[data-channel-rename] button[type=submit]').click();
    await expect(rows).toContainText(name + ' A');
    await expect(area.locator('#list-q')).toHaveValue(name);
    await rows.getByRole('button', { name: 'Выключить канал ' + name + ' A' }).click();
    await area.locator('[data-channel-confirm]').getByRole('link', { name: 'Отмена' }).click();
    await expect(area.locator('#channel-kind')).toHaveValue('test');
    await expect(rows).toContainText('работает');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  } finally {
    await context.close();
  }
});
