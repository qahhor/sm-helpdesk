import { createHash, randomBytes } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { MOCK_TELEGRAM, TELEGRAM_WEBHOOK_SECRET, uniqueTelegramId } from './helpers/telegram';

// Веха C1, сценарий SC1 (ТЗ 19.12, 19.19): клиент привязывает Telegram кодом из портала, пишет боту текст и фото,
// получает подсказку или сразу вопрос о влиянии, выбирает влияние кнопкой и получает номер обращения; сотрудник
// отвечает из рабочего места, ответ уходит в Telegram и виден клиенту в портале. Telegram: ложный Bot API (порт 3192),
// бот подключён строкой аккаунта telegram_bot, обновления приходят на адрес вебхука с ключом.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'сценарий проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('care') });

const main = (page: Page) => page.getByRole('main');
let updateSerial = 0;

/** Аккаунт бота: один на портал, ключ вебхука новый в каждом прогоне. */
async function telegramAccount(): Promise<{ accountId: string; key: string }> {
  const key = randomBytes(32).toString('base64url');
  const [row] = await dbRows<{ account_id: string }>(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config) values ('telegram_bot', '@smartup_hub_dev_bot', $1, 'TELEGRAM_BOT_TOKEN', '{"username":"smartup_hub_dev_bot"}')
     on conflict (kind) where kind = 'telegram_bot' do update set webhook_key_hash = excluded.webhook_key_hash, status = 'active' returning account_id`,
    [createHash('sha256').update(key).digest('hex')],
  );
  return { accountId: row!.account_id, key };
}

async function send(request: APIRequestContext, key: string, from: number, payload: Record<string, unknown>): Promise<void> {
  const updateId = Number(`${String(Date.now()).slice(-8)}${(updateSerial++ % 100).toString().padStart(2, '0')}`);
  const user = { id: from, is_bot: false, first_name: 'Клиент', username: `e2e${from}` };
  const body =
    'callback' in payload
      ? { update_id: updateId, callback_query: { id: `q${updateId}`, from: user, data: payload.callback, message: { message_id: 1, chat: { id: from, type: 'private' } } } }
      : { update_id: updateId, message: { message_id: updateId, from: user, chat: { id: from, type: 'private' }, date: Math.floor(Date.now() / 1000), ...payload } };
  const response = await request.post(`/api/webhooks/channels/${key}`, { data: body, headers: { 'x-telegram-bot-api-secret-token': TELEGRAM_WEBHOOK_SECRET } });
  expect(response.status()).toBe(200);
}

type Sent = { chat_id: string; text: string; reply_markup?: { inline_keyboard?: { text: string; callback_data?: string }[][] } };

/** Кнопка последнего сообщения бота в диалоге, данные которой начинаются с prefix. */
async function botButton(chat: number, prefixes: string[]): Promise<string> {
  let data = '';
  await expect
    .poll(async () => {
      const sent = (await (await fetch(`${MOCK_TELEGRAM}/__sent`)).json()) as Sent[];
      const last = sent.filter((m) => m.chat_id === String(chat)).at(-1);
      data = last?.reply_markup?.inline_keyboard?.flat().find((b) => prefixes.some((p) => b.callback_data?.startsWith(p)))?.callback_data ?? '';
      return data;
    }, { timeout: 20_000 })
    .not.toBe('');
  return data;
}

async function botTexts(chat: number): Promise<string[]> {
  const sent = (await (await fetch(`${MOCK_TELEGRAM}/__sent`)).json()) as Sent[];
  return sent.filter((m) => m.chat_id === String(chat)).map((m) => m.text);
}

test('SC1: привязка кодом, текст и фото, влияние кнопкой, номер обращения; ответ сотрудника приходит в Telegram и виден в портале', async ({ page, browser, request }) => {
  // Вход клиента, разбор фоновым процессом и отправка очереди: сценарий дольше обычного теста.
  test.setTimeout(180_000);
  const account = await telegramAccount();
  const telegramId = uniqueTelegramId();

  // 1. Клиент открывает бота по ссылке из портала: код привязки.
  // Новый контекст получает настройки теста, в том числе вход сотрудника: клиенту нужно пустое состояние.
  const clientContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const client = await clientContext.newPage();
  await signInAsCustom(client, { sub: uniqueSub(), name: 'Клиент бота', company_id: '501', company_name: 'ACME Trade' });
  await client.goto('/ru/settings');
  const href = await client.getByRole('link', { name: 'Привязать Telegram' }).getAttribute('href');
  const redirect = await client.request.get(href ?? '', { maxRedirects: 0 });
  const code = new URL(redirect.headers().location ?? '').searchParams.get('start') ?? '';
  await send(request, account.key, telegramId, { text: `/start ${code}` });
  await expect
    .poll(async () => (await dbRows<{ verified: string }>(`select verified from hdu_contact_identities where kind = 'telegram' and external_id = $1`, [String(telegramId)]))[0]?.verified, { timeout: 20_000 })
    .toBe('linked');

  // 2. Текст и фото.
  const problem = `Не печатается чек после обновления ${Date.now()}`;
  await send(request, account.key, telegramId, { text: problem });
  await send(request, account.key, telegramId, { caption: 'Так выглядит ошибка', photo: [{ file_id: 'e2e-photo', file_size: 14, width: 10, height: 10 }] });

  // 3. Подсказка решения или сразу вопрос о влиянии; "Не помогло", если подсказка была.
  const first = await botButton(telegramId, ['d:n:', 'i:major:']);
  if (first.startsWith('d:n:')) await send(request, account.key, telegramId, { callback: first });
  const impact = await botButton(telegramId, ['i:major:']);
  await send(request, account.key, telegramId, { callback: impact });

  // 4. Обращение создано с влиянием "Серьёзно мешает", номер пришёл в Telegram.
  let number = 0;
  await expect
    .poll(async () => {
      const rows = await dbRows<{ number: number; priority: string }>(
        `select t.number::int as number, t.priority from hdt_tickets t join hdh_ticket_links l on l.ticket_id = t.ticket_id join hdh_threads h on h.thread_id = l.thread_id
          where h.account_id = $1 and h.external_id = $2`,
        [account.accountId, String(telegramId)],
      );
      number = rows[0]?.priority === 'p2' ? rows[0].number : 0;
      return number;
    }, { timeout: 20_000 })
    .toBeGreaterThan(0);
  await expect.poll(async () => (await botTexts(telegramId)).some((t) => t.includes(`SUP-${number}`)), { timeout: 20_000 }).toBe(true);

  // 5. Сотрудник отвечает из рабочего места в канал Telegram.
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(main(page)).toContainText(problem);
  const form = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(form).toHaveAttribute('data-ready', '');
  await expect(form.getByLabel('Канал', { exact: true }).locator('option:checked')).toContainText('smartup_hub_dev_bot');
  const reply = `Перезапустите службу печати ${Date.now()}`;
  await form.getByLabel('Текст ответа', { exact: true }).fill(reply);
  await form.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(page).toHaveURL(/done=sent/);
  await expect.poll(async () => (await botTexts(telegramId)).some((t) => t.startsWith(reply)), { timeout: 20_000 }).toBe(true);

  // Клиент видит ответ в портале.
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(main(client)).toContainText(reply);
  await clientContext.close();
});
