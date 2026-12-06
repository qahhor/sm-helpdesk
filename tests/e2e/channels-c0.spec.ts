import { createHash, randomBytes, randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { E2E_TEST_CHANNEL_SECRET } from '../../playwright.config';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Веха C0 "Основа каналов" (ТЗ 19.19: заглушка канала проходит путь "сообщение -> обращение -> ответ -> доставка";
// CH-11, CH-17, CH-53; поток событий 19.9). Сообщение приходит вебхуком заглушки, его разбирает фоновый процесс,
// сотрудник видит обращение со значком канала, отвечает в канал, отметки доставки и новое сообщение клиента
// появляются на странице без обновления.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('care') });

const main = (page: Page) => page.getByRole('main');

async function testAccount(): Promise<{ accountId: string; key: string; name: string }> {
  const key = randomBytes(32).toString('base64url');
  const name = `Заглушка ${randomUUID().slice(0, 6)}`;
  const [row] = await dbRows<{ account_id: string }>(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref) values ('test', $1, $2, 'TEST_CHANNEL_SECRET') returning account_id`,
    [name, createHash('sha256').update(key).digest('hex')],
  );
  return { accountId: row!.account_id, key, name };
}

async function post(request: APIRequestContext, key: string, body: Record<string, unknown>): Promise<void> {
  const response = await request.post(`/api/webhooks/channels/${key}`, { data: body, headers: { 'x-hub-test-secret': E2E_TEST_CHANNEL_SECRET } });
  expect(response.status()).toBe(200);
}

const event = (chat: string, extra: Record<string, unknown>) => ({ id: `e2e-${randomUUID()}`, at: new Date().toISOString(), chat: { id: chat }, from: { id: chat, name: 'Клиент канала' }, ...extra });

test('C0: сообщение из канала становится обращением, ответ уходит в канал, доставка и новое сообщение видны без обновления', async ({ page, request }) => {
  const account = await testAccount();
  const chat = `chat-${randomUUID().slice(0, 8)}`;
  const text = `Не печатается чек ${Date.now()}`;
  await post(request, account.key, event(chat, { text }));
  let number = 0;
  await expect
    .poll(async () => {
      const rows = await dbRows<{ number: number }>(
        `select t.number::int as number from hdh_inbound i join hdt_tickets t on t.ticket_id = i.ticket_id where i.account_id = $1 and i.result = 'message'`,
        [account.accountId],
      );
      number = rows[0]?.number ?? 0;
      return number;
    }, { timeout: 20_000 })
    .toBeGreaterThan(0);

  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(main(page)).toContainText(text);
  await expect(main(page).getByLabel('Канал', { exact: true })).toHaveValue(/.+/);
  await expect(main(page).getByLabel('Канал', { exact: true }).locator('option:checked')).toContainText(account.name);
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  const form = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(form).toHaveAttribute('data-ready', '');
  const reply = `Перезапустите службу печати ${Date.now()}`;
  await form.getByLabel('Текст ответа', { exact: true }).fill(reply);
  await form.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(page).toHaveURL(/done=sent/);
  const delivery = main(page).locator('[data-delivery]').last();
  await expect(delivery).toBeVisible();

  // Фоновый процесс отправил ответ заглушкой: её внешний идентификатор out-<строка очереди>.
  let outboxId = '';
  await expect
    .poll(async () => {
      const rows = await dbRows<{ outbox_id: string; status: string }>(
        `select o.outbox_id, o.status from hdn_outbox o join hdh_threads t on t.thread_id = o.thread_id where t.account_id = $1 and o.template = 'channel_reply'`,
        [account.accountId],
      );
      outboxId = rows[0]?.status === 'sent' ? rows[0].outbox_id : '';
      return outboxId;
    }, { timeout: 20_000 })
    .not.toBe('');
  await expect(delivery).toHaveAttribute('data-delivery', 'sent', { timeout: 15_000 });

  // Отметка "доставлено" и новое сообщение клиента появляются без перезагрузки страницы.
  await post(request, account.key, event(chat, { delivery: { messageId: `out-${outboxId}`, status: 'delivered' } }));
  await expect(main(page).locator('[data-delivery]').last()).toHaveAttribute('data-delivery', 'delivered', { timeout: 15_000 });
  const followUp = `Спасибо, проверю ${Date.now()}`;
  await post(request, account.key, event(chat, { text: followUp, replyTo: `out-${outboxId}` }));
  await expect(main(page)).toContainText(followUp, { timeout: 15_000 });
  await expect(main(page).locator('[data-channel="test"]').first()).toBeVisible();
});

test('C0: экран "Каналы" показывает аккаунт, состояние и сообщения за 30 дней', async ({ browser, request }) => {
  const account = await testAccount();
  await post(request, account.key, event(`chat-${randomUUID().slice(0, 8)}`, { text: 'Проверка экрана каналов' }));
  const context = await browser.newContext({ storageState: storageStateOf('admin') });
  const page = await context.newPage();
  await page.goto('/ru/agent/settings/channels');
  const row = main(page).locator(`tr[data-channel-account="${account.name}"]`);
  await expect(row).toContainText('Заглушка канала');
  await expect(row).toContainText('работает');
  // Счётчик за 30 дней считает разобранные сообщения: фоновый процесс мог ещё не разобрать событие.
  await expect
    .poll(async () => {
      await page.reload();
      return (await row.textContent()) ?? '';
    }, { timeout: 20_000 })
    .toContain('1 сообщение');
  await expect(row.getByRole('button', { name: `Выключить канал ${account.name}` })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  // Выключение только через подтверждение с последствием (аудит 06.12.2026, Н1): отмена ничего не меняет.
  await row.getByRole('button', { name: `Выключить канал ${account.name}` }).click();
  const confirm = main(page).locator('[data-channel-confirm]');
  await expect(confirm.getByRole('heading', { name: `Выключить канал ${account.name}?` })).toBeVisible();
  await expect(confirm).toContainText('перестанут становиться обращениями');
  await confirm.getByRole('link', { name: 'Отмена' }).click();
  await expect(row).toContainText('работает');
  await row.getByRole('button', { name: `Выключить канал ${account.name}` }).click();
  await main(page).locator('[data-channel-confirm]').getByRole('button', { name: 'Выключить', exact: true }).click();
  await expect(main(page).getByRole('status')).toContainText('Состояние канала изменено');
  await expect(row).toContainText('выключен');
  // Включение одним нажатием: оно ничего не ломает.
  await row.getByRole('button', { name: `Включить канал ${account.name}` }).click();
  await expect(row).toContainText('работает');
  await context.close();
});
