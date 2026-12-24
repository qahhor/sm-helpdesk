import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// HDH1, часть Г (разбор hdh-improve.md, У2, У3, У5; решение 0600): формы экрана "Каналы" после отказа сохраняют
// введённое, ошибка открывает вкладку своей формы, "Сделать основным" спрашивает перед сменой.

const main = (page: Page) => page.getByRole('main');

// Та же запись, что в chat-c5. Эти проверки должны работать и при отдельном запуске раздела.
async function ensureWhatsAppNumber() {
  await dbRows(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config, is_primary)
     values ('whatsapp_number', 'WhatsApp поддержки', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'WHATSAPP_ACCESS_TOKEN',
             '{"phoneNumberId":"100200300400","wabaId":"900800700","displayPhone":"998712000000"}', true)
     on conflict do nothing`,
  );
}

test.describe('администратор', () => {
  // Каналы меняет только свежий вход администратора (не старше 15 минут): тест входит сам, сохранённая сессия к
  // проекту narrow старше (план AU2, И3-5).
  test.use({ storageState: { cookies: [], origins: [] } });
  test.beforeEach(async ({ page }) => signInStaff(page, staffAccount('admin')));

  test('У2: отказ в форме записи разговоров сохраняет основание, срок и узлы', async ({ page }) => {
    await page.goto('/ru/agent/settings/channels?tab=recording');
    const section = main(page).locator('[data-recording-section]');
    await section.getByLabel('Основание').fill('Заключение юриста № 12 от 15.12.2026');
    // Срок вне допустимого: модуль отказывает, страница не перезагружается.
    await section.getByLabel('Срок хранения, дней').fill('0');
    await section.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(section.getByText('Проверьте данные и повторите.')).toBeVisible();
    await expect(section.getByLabel('Основание')).toHaveValue('Заключение юриста № 12 от 15.12.2026');
    await expect(section.getByLabel('Срок хранения, дней')).toHaveValue('0');
    await expect(page).toHaveURL(/\?tab=recording$/);
  });

  test('У2: отказ в подключении WhatsApp сохраняет название и идентификаторы, секреты не возвращаются', async ({ page }) => {
    await page.goto('/ru/agent/settings/channels?tab=whatsapp');
    // Номер уже подключён: форма второго номера свёрнута под "Подключить ещё номер" (решение 0340).
    const more = main(page).locator('[data-whatsapp-add]');
    if ((await more.count()) > 0) await more.locator('summary').click();
    const form = main(page).locator('[data-whatsapp-connect-form]');
    test.skip((await form.count()) === 0, 'WhatsApp на этом стенде уже подключён или выключен');
    // Номер уже подключён (другой тест прогона): форма второго номера свёрнута под "Подключить ещё номер".
    const add = main(page).locator('details[data-whatsapp-add]');
    if ((await add.count()) > 0 && !(await add.evaluate((el) => (el as HTMLDetailsElement).open))) await add.locator(':scope > summary').click();
    await form.getByLabel('Название').fill('Продажи');
    await form.getByLabel('Номер WhatsApp с кодом страны').fill('+998 90 111 22 33');
    // Идентификатор номера не из цифр: отказ invalid_input.
    await form.getByLabel('Идентификатор номера (Phone number ID)').fill('abc');
    await form.getByLabel('Идентификатор бизнес-аккаунта (WABA ID)').fill('1234567');
    await form.getByRole('button', { name: 'Подключить WhatsApp' }).click();
    await expect(form.getByRole('alert').or(form.locator('[role="status"]')).first()).toBeVisible();
    await expect(form.getByLabel('Название')).toHaveValue('Продажи');
    await expect(form.getByLabel('Номер WhatsApp с кодом страны')).toHaveValue('+998 90 111 22 33');
    await expect(form.getByLabel('Идентификатор бизнес-аккаунта (WABA ID)')).toHaveValue('1234567');
  });

  test('У3: сохранение цен WhatsApp возвращает на вкладку WhatsApp, а не на "Все каналы"', async ({ page }) => {
    await ensureWhatsAppNumber();
    await page.goto('/ru/agent/settings/channels?tab=whatsapp');
    const billing = main(page).locator('[data-wa-billing]');
    // Те же значения: сохранение ничего не меняет, проверяется только вкладка после перехода.
    await billing.getByRole('button', { name: 'Сохранить цены и предел' }).click();
    await expect(page).toHaveURL(/done=billing&tab=whatsapp/);
    await expect(main(page).getByRole('navigation', { name: 'Виды каналов' }).getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('aria-current', 'page');
  });

  test('У5: "Сделать основным" сначала спрашивает, "Отмена" ничего не меняет', async ({ page }) => {
    await ensureWhatsAppNumber();
    const name = `WhatsApp UX9 ${test.info().project.name} ${Date.now()}`;
    const [extra] = await dbRows<{ account_id: string }>(
      `insert into hdh_accounts (kind, name, webhook_key_hash, config, is_primary)
       values ('whatsapp_number', $1, encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
               jsonb_build_object('phoneNumberId', $2::text, 'wabaId', '900800700'), false) returning account_id`,
      [name, String(Date.now())],
    );
    try {
      await page.goto('/ru/agent/settings/channels');
      const button = main(page).getByRole('button', { name: 'Сделать основным: ' + name, exact: true });
      await button.click();
      await expect(main(page).getByTestId('confirm-submit')).toContainText('основным?');
      await main(page).getByTestId('confirm-submit').getByRole('button', { name: 'Отмена' }).click();
      await expect(main(page).getByTestId('confirm-submit')).toHaveCount(0);
      await expect(button).toBeVisible();
      await expect(page).not.toHaveURL(/done=primary/);
    } finally {
      await dbRows('delete from hdh_accounts where account_id = $1 and name = $2', [extra.account_id, name]);
    }
  });
});
