import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { mailLink } from './helpers/mail';
import { createStaffInvitation, signInStaff, staffAccount } from './helpers/staff';
import { ensureTelegramAccount } from './helpers/telegram';

// Четвёртая очередь аудита удобства (решение 0318): отзыв и повтор приглашения сотрудника (Н5), таблица "Что может
// каждая роль" и проверка бота Telegram (Н7). Общих сотрудников тестов не трогаем: приглашение своё.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const main = (page: Page) => page.getByRole('main');
const uniqueEmail = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@smartup.example`;
const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('администратор отправляет приглашение заново и отзывает его; таблица прав ролей', async ({ page, browser }) => {
  // Сценарий длинный: вход, два письма, вторая вкладка и две проверки axe на странице сотрудников с меню раздела (U2-3).
  test.setTimeout(60_000);
  const email = uniqueEmail('e2e-ux5');
  // Первое приглашение командой консоли: она печатает ссылку, письма нет.
  const firstLink = `/ru/staff/setup?token=${createStaffInvitation({ email, name: 'Приглашённый', role: 'agent_l1' })}`;
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/staff');
  const row = () => page.getByRole('row', { name: new RegExp(email.replace(/[.]/g, '\\.')) });
  await expect(row()).toContainText('Ждёт ответа');

  // Повтор: новая ссылка письмом, прежняя не работает.
  await row().getByRole('button', { name: `Отправить заново приглашение для ${email}` }).click();
  await expect(main(page).getByRole('status').first()).toContainText('Новое приглашение отправляется на почту');
  const guestContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const guest = await guestContext.newPage();
  await guest.goto(await mailLink(email, 'staff-invitation'));
  await expect(guest.getByLabel('Пароль', { exact: true })).toBeVisible();
  await guest.goto(firstLink);
  await expect(guest.getByLabel('Пароль', { exact: true })).toHaveCount(0);

  // Отзыв через подтверждение: строка уходит, ссылка не работает.
  await row().getByRole('button', { name: `Отозвать приглашение для ${email}` }).click();
  const confirm = main(page).locator('[data-revoke-confirm]');
  await expect(confirm.getByRole('heading', { name: `Отозвать приглашение для ${email}?` })).toBeVisible();
  expect(await serious(page)).toEqual([]);
  await confirm.getByRole('button', { name: 'Отозвать приглашение' }).click();
  await expect(main(page).getByRole('status').first()).toContainText('Приглашение отозвано');
  await expect(row()).toHaveCount(0);
  await guest.goto(await mailLink(email, 'staff-invitation'));
  await expect(guest.getByLabel('Пароль', { exact: true })).toHaveCount(0);
  await guestContext.close();

  // Что может каждая роль: раздел раскрывается, значения текстом.
  await main(page).getByText('Что может каждая роль', { exact: true }).click();
  const matrix = main(page).locator('[data-role-matrix]');
  await expect(matrix).toBeVisible();
  await expect(matrix.locator('[data-capability="staff"] [data-role="admin"]')).toHaveText('Да');
  await expect(matrix.locator('[data-capability="staff"] [data-role="care"]')).toHaveText('Нет');
  await expect(matrix.locator('[data-capability="tickets"] [data-role="product"]')).toHaveText('Только чтение');
  await expect(matrix.locator('[data-capability="settings"] [data-role="care"]')).toHaveText('Частично');
  expect(await serious(page)).toEqual([]);
});

test('кнопка "Проверить" на вкладке Telegram показывает состояние бота и ничего не меняет', async ({ page }) => {
  await ensureTelegramAccount();
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/channels?tab=telegram');
  await main(page).locator('[data-telegram-connect]').getByRole('button', { name: 'Проверить' }).click();
  await expect(page).toHaveURL(/tab=telegram&check=1$/);
  const check = main(page).locator('[data-telegram-check]');
  await expect(check).toContainText('Итог проверки');
  await expect(check).toContainText(/отвечает, @\w+/);
  await expect(check).toContainText('Вебхук');
  await expect(check).toContainText('Ждут доставки');
  await expect(check).toContainText('включён');
  expect(await serious(page)).toEqual([]);
});
