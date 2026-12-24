import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// Экран "Уведомления и почта" (план M4, задача 12, решение 23): администратор задаёт адреса поддержки, показываемый
// адрес клиенты видят в подвале кабинета.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'настройки проверяются на ноутбуке');
});
// Настройки меняет только свежий вход администратора (не старше 15 минут): тест входит сам, без сохранённой сессии.
test.use({ storageState: { cookies: [], origins: [] } });

const main = (page: Page) => page.getByRole('main');

test('администратор добавляет два адреса поддержки, показываемый виден в подвале портала', async ({ page, browser }) => {
  const first = `support-${Date.now()}@greenwhite.test`;
  const second = `help-${Date.now()}@smartup24.test`;
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings');
  await main(page).getByRole('link', { name: /Уведомления и почта/ }).first().click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/mail/);

  // Прежние адреса других запусков убираются, первый новый становится показываемым сам.
  for (const box of await main(page).getByRole('checkbox', { name: 'Убрать' }).all()) await box.check();
  await main(page).getByLabel('Новый адрес поддержки').fill(first);
  await main(page).getByRole('button', { name: 'Сохранить адреса' }).click();
  await expect(main(page).locator('[data-focus-notice]').getByRole('status')).toContainText('Адреса поддержки сохранены.');
  await main(page).getByLabel('Новый адрес поддержки').fill(second);
  await main(page).getByRole('button', { name: 'Сохранить адреса' }).click();
  await main(page).getByRole('radio', { name: second }).check();
  await main(page).getByRole('button', { name: 'Сохранить адреса' }).click();
  await expect(main(page).locator(`li[data-address="${second}"]`)).toContainText('Показывать клиентам');
  await expect(main(page).locator(`li[data-address="${first}"]`)).toContainText('Приём не проверялся');
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const portal = await client.newPage();
  await portal.goto('/ru');
  const footer = portal.getByRole('contentinfo');
  await expect(footer).toContainText(`Поддержка: ${second}`);
  await expect(footer.getByRole('link', { name: second })).toHaveAttribute('href', `mailto:${second}`);
  await client.close();

  await main(page).getByLabel('Новый адрес поддержки').fill(second.toUpperCase());
  await main(page).getByRole('button', { name: 'Сохранить адреса' }).click();
  await expect(main(page).getByRole('alert')).toContainText('уже есть');
  await expect(main(page).getByLabel('Новый адрес поддержки')).toHaveValue(second.toUpperCase());
  await main(page).getByLabel('Новый адрес поддержки').clear();
  // Playwright использует файловую почту. Отправка проверки сама по себе ещё не подтверждает приём.
  const item = main(page).locator(`li[data-address="${first}"]`);
  await item.getByRole('button', { name: /Проверить приём/ }).click();
  await expect(item).toContainText('Ждём письмо');
  await main(page).getByRole('button', { name: 'Обновить статус' }).click();
  await expect(item).toContainText('Ждём письмо');
});

test('срок "взять в работу" после передачи: администратор задаёт минуты, пустое поле возвращает срок первого ответа (FR-LINE-06)', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla');
  const field = main(page).getByLabel('P1, минут');
  await field.fill('15');
  await main(page).getByRole('region', { name: 'Взять в работу после передачи' }).getByRole('button', { name: 'Сохранить' }).click();
  await expect(main(page).getByText('Срок "взять в работу" сохранён')).toBeVisible();
  await expect(main(page).getByLabel('P1, минут')).toHaveValue('15');
  expect((await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  // Возврат к сроку первого ответа: поле пустое.
  await main(page).getByLabel('P1, минут').fill('');
  await main(page).getByRole('region', { name: 'Взять в работу после передачи' }).getByRole('button', { name: 'Сохранить' }).click();
  await expect(main(page).getByLabel('P1, минут')).toHaveValue('');
});

test('UX9: настройки дежурных сохраняют обычные поля при ошибке и скрывают токен', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/ru/agent/settings/mail');
  await main(page).getByRole('link', { name: /Дежурные/ }).click();
  const form = main(page).locator('[data-mail-duty]');
  await expect(form.locator('#oncall-token')).toHaveCount(0);
  await form.locator('#oncall-emails').fill('duty@example.test, wrong');
  await form.locator('#oncall-chat').fill('@hub_test');
  await form.locator('#oncall-bot-own').check();
  await form.locator('#oncall-token').fill('12345:example_only');
  await form.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await expect(form.locator('#oncall-emails')).toHaveValue('duty@example.test, wrong');
  await expect(form.locator('#oncall-chat')).toHaveValue('@hub_test');
  await expect(form.locator('#oncall-token')).toHaveValue('');
  await expect(form.locator('#oncall-bot-own')).toBeChecked();
  expect(page.url()).not.toContain('example_only');
  await form.locator('#oncall-bot-main').check();
  await expect(form.locator('#oncall-token')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('UX9: отмена и подтверждение снятия ограничений по одному адресу независимо для входящих и исходящих', async ({ page }) => {
  const address = `ux9-${Date.now()}@mail.example.test`;
  await signInStaff(page, staffAccount('admin'));
  await dbRows("insert into hdn_suppressions (address, reason) values ($1, 'bounce')", [address]);
  try {
    await dbRows("insert into hdn_blocked_senders (address, blocked_by) select $1, user_id from hdu_staff where role='admin' limit 1", [address]);
    await page.goto('/ru/agent/settings/mail?tab=limits');
    await page.setViewportSize({ width: 360, height: 800 });
    const outgoing = main(page).locator('[data-mail-suppressed]');
    const incoming = main(page).locator('[aria-labelledby="mail-blocked"]');
    const entry = outgoing.getByRole('listitem').filter({ hasText: address });
    await outgoing.getByRole('searchbox').fill('missing-' + address);
    await expect(entry).toHaveCount(0);
    await outgoing.getByRole('searchbox').fill(address.toUpperCase());
    await entry.getByRole('button').click();
    await entry.getByRole('button', { name: 'Отмена' }).click();
    await expect(entry.getByRole('button')).toBeFocused();
    await entry.getByRole('button').click();
    await entry.getByRole('button', { name: 'Снова отправлять письма' }).click();
    await expect(entry).toHaveCount(0);
    await expect(incoming).toContainText(address);
    const sender = incoming.getByRole('listitem').filter({ hasText: address });
    await sender.getByRole('button').click();
    await sender.getByRole('button', { name: 'Убрать из спама' }).click();
    await expect(sender).toHaveCount(0);
    await expect(page).toHaveURL(/tab=limits/);
  } finally {
    await dbRows('delete from hdn_suppressions where address=$1', [address]);
    await dbRows('delete from hdn_blocked_senders where address=$1', [address]);
  }
});
