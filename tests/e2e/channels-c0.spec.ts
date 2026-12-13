import { createHash, randomBytes, randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { E2E_TEST_CHANNEL_SECRET } from '../../playwright.config';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';
import { confirmReply } from './helpers/ticket-page';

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
  await confirmReply(page);
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Ответ отправлен' })).toBeVisible();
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

test('C0: экран "Каналы" показывает аккаунт, состояние и сообщения за месяц', async ({ browser, request }) => {
  const account = await testAccount();
  await post(request, account.key, event(`chat-${randomUUID().slice(0, 8)}`, { text: 'Проверка экрана каналов' }));
  const context = await browser.newContext({ storageState: storageStateOf('admin') });
  const page = await context.newPage();
  await page.goto('/ru/agent/settings/channels');
  const row = main(page).locator(`tr[data-channel-account="${account.name}"]`);
  await expect(row).toContainText('Заглушка канала');
  await expect(row).toContainText('работает');
  // Счётчик за месяц считает разобранные сообщения: фоновый процесс мог ещё не разобрать событие.
  await expect
    .poll(async () => {
      await page.reload();
      return (await row.textContent()) ?? '';
    }, { timeout: 20_000 })
    .toContain('1 сообщение');
  await expect(row.getByRole('button', { name: `Выключить канал ${account.name}` })).toBeVisible();
  // Таблица по ТЗ 19.14 (план MR4, решение 0500): столбцы "За месяц", "Расходы", "Проверка"; у заглушки расходов и проверки нет.
  const table = main(page).getByRole('table', { name: 'Каналы связи' });
  for (const column of ['За месяц', 'Расходы', 'Проверка']) await expect(table.getByRole('columnheader', { name: column })).toBeVisible();
  await expect(row.locator('[data-channel-cost]')).toHaveText('нет');
  await expect(row.locator('[data-channel-check]')).toHaveText('нет');
  // Одна кнопка подключения: меню видов каналов ведёт на вкладку вида.
  await page.locator('[data-menu="connect-channel"] summary').click();
  await expect(page.locator('[data-connect-menu]').getByRole('link')).toHaveText(['Telegram-бот', 'Номер WhatsApp', 'Чат на сайте', 'Телефония (АТС)']);
  await page.keyboard.press('Escape');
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

// Веха CA, поток Б, задача Б1 (CH-53; решение 0296, ответ 5; план CA, решение 8): значок канала у каждого сообщения в
// ленте сотрудника с подписью при наведении и для экранного диктора; сообщение портала в живом режиме получает значок
// "чат". Клиент значков не видит.
test('CH-53: значок канала у сообщений портала, почты, Telegram и чата у сотрудника; у клиента значков нет', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Значки каналов');
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string; author_id: string }>(`select ticket_id, org_id, author_id from hdt_tickets where number = $1`, [number]);
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const message = (body: string, source: string, at: string) =>
    dbRows(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, source, created_on, modified_on) values ($1, $2, $3, 'client', $4, false, $5, $6, $6)`, [
      ticket!.org_id,
      ticket!.ticket_id,
      ticket!.author_id,
      body,
      source,
      at,
    ]);
  const mode = (from: string, to: string, at: string) =>
    dbRows(`insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, payload, is_internal, created_on, modified_on) values ($1, $2, 'mode', 'system', $3, true, $4, $4)`, [
      ticket!.org_id,
      ticket!.ticket_id,
      JSON.stringify({ from, to }),
      at,
    ]);
  await message('Письмо клиента о накладной', 'email', minutesAgo(50));
  await mode('async', 'live', minutesAgo(40));
  await message('Сообщение в живом чате', 'portal', minutesAgo(35));
  await mode('live', 'async', minutesAgo(30));
  await message('Сообщение со страницы обращения', 'portal', minutesAgo(20));
  await message('Сообщение из Telegram', 'telegram', minutesAgo(10));

  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const icon = (text: string) => main(page).locator('article', { hasText: text }).locator('[data-channel]');
  await expect(icon('Письмо клиента о накладной')).toHaveAttribute('data-channel', 'email');
  await expect(icon('Письмо клиента о накладной')).toHaveAccessibleName('Канал: почта');
  await expect(icon('Сообщение в живом чате')).toHaveAttribute('data-channel', 'chat');
  await expect(icon('Сообщение в живом чате')).toHaveAttribute('title', 'Канал: чат');
  await expect(icon('Сообщение со страницы обращения')).toHaveAttribute('data-channel', 'portal');
  await expect(main(page).getByRole('img', { name: 'Канал: портал' }).first()).toBeVisible();
  await expect(icon('Сообщение из Telegram')).toHaveAttribute('data-channel', 'telegram');
  await expect(icon('Сообщение из Telegram')).toHaveAccessibleName('Канал: Telegram');
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  // Клиент на странице своего обращения видит сообщения без значков каналов.
  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const clientPage = await client.newPage();
  await clientPage.goto(`/ru/tickets/SUP-${number}`);
  await expect(clientPage.getByRole('main')).toContainText('Сообщение из Telegram');
  await expect(clientPage.locator('[data-channel]')).toHaveCount(0);
  await expect(clientPage.getByRole('img', { name: /^Канал:/ })).toHaveCount(0);
  await client.close();
});
