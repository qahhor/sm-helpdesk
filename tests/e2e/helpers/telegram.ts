import { createHash } from 'node:crypto';
import { expect } from '@playwright/test';
import { dbRows } from './db';

// Telegram в браузерных тестах: ложный Bot API (scripts/mock-telegram.mjs, порт 3192) и вебхук портала.
// С вехи C2 обновления приходят только на адрес с ключом аккаунта бота (/api/webhooks/channels/{ключ}) и разбираются
// фоновым процессом: помощник ждёт ответа бота, а не читает его сразу. Номера событий и аккаунты Telegram уникальны в
// каждом прогоне: база разработки хранит принятые события.

export const MOCK_TELEGRAM = 'http://localhost:3192';
export const TELEGRAM_WEBHOOK_SECRET = 'e2e-telegram-webhook-secret-0123456789abcdef';
const PORTAL = 'http://localhost:3100';
/** Ключ адреса вебхука бота в браузерных тестах: один на прогон, все наборы пишут на него. */
export const E2E_TELEGRAM_KEY = 'e2eTelegramWebhookKey0123456789abcdefABCDEF';

let serial = 0;
/** Аккаунт Telegram, которого ещё не было. */
export const uniqueTelegramId = () => Number(`8${String(Date.now()).slice(-8)}${(serial++ % 10).toString()}`);

let accountReady: Promise<string> | null = null;

/**
 * Аккаунт клиентского бота с постоянным ключом вебхука: создаётся один раз, повторный вызов ничего не меняет.
 * Блокировка нужна пустой базе: два набора, начатые вместе, вставляли аккаунт одновременно, и "on conflict" по
 * основному боту не спасал от второго ограничения, на ключ вебхука.
 */
export function ensureTelegramAccount(): Promise<string> {
  accountReady ??= dbRows<{ account_id: string }>(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config, is_primary)
     select 'telegram_bot', '@smartup_hub_dev_bot', $1, 'TELEGRAM_BOT_TOKEN', '{"username":"smartup_hub_dev_bot"}'::jsonb, true
     from (select pg_advisory_xact_lock(hashtext('e2e-telegram-account'))) as one_at_a_time
     on conflict (kind) where is_primary do update set webhook_key_hash = excluded.webhook_key_hash, status = 'active', config = excluded.config returning account_id`,
    [createHash('sha256').update(E2E_TELEGRAM_KEY).digest('hex')],
  ).then((rows) => rows[0]?.account_id as string);
  return accountReady;
}

/** Обновление Bot API на адрес вебхука бота. Ответ портала: 200 (записано или повтор). */
export async function postTelegramUpdate(update: unknown): Promise<void> {
  await ensureTelegramAccount();
  const response = await fetch(`${PORTAL}/api/webhooks/channels/${E2E_TELEGRAM_KEY}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': TELEGRAM_WEBHOOK_SECRET },
    body: JSON.stringify(update),
  });
  expect(response.status).toBe(200);
}

type Sent = { chat_id: string; text: string; reply_markup?: { inline_keyboard?: { text: string; url?: string; callback_data?: string }[][] } };

export async function sentTo(chatId: number): Promise<Sent[]> {
  return ((await (await fetch(`${MOCK_TELEGRAM}/__sent`)).json()) as Sent[]).filter((m) => m.chat_id === String(chatId));
}

/** Ответ бота на последнее отправленное событие, ещё не прочитанный тестом. */
const replies = new Map<number, Sent>();

/** Событие бота, как его прислал бы Telegram. Ждёт первого ответа бота в этот диалог (разбор идёт в фоновом процессе). */
export async function sendTelegramUpdate(opts: { from: number; text?: string; callback?: string }): Promise<void> {
  const update_id = Number(`${String(Date.now()).slice(-9)}${(serial++ % 100).toString().padStart(2, '0')}`);
  const from = { id: opts.from, is_bot: false, first_name: 'Тест', username: `e2e${opts.from}` };
  const chat = { id: opts.from, type: 'private' };
  const body =
    opts.callback !== undefined
      ? { update_id, callback_query: { id: `q${update_id}`, from, data: opts.callback, message: { message_id: 1, chat } } }
      : { update_id, message: { message_id: update_id, from, chat, date: Math.floor(Date.now() / 1000), text: opts.text ?? '' } };
  // Бот отвечает на событие иногда несколькими сообщениями (привязка и меню): ждём, пока он допишет ответы на
  // прежние события, иначе первым "ответом" на это событие окажется хвост прежнего (веха C2).
  let before = (await sentTo(opts.from)).length;
  for (let settled = 0; settled < 3; ) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const now = (await sentTo(opts.from)).length;
    settled = now === before ? settled + 1 : 0;
    before = now;
  }
  await postTelegramUpdate(body);
  let reply: Sent | undefined;
  await expect
    .poll(async () => {
      reply = (await sentTo(opts.from))[before];
      return Boolean(reply);
    }, { timeout: 20_000 })
    .toBe(true);
  if (reply) replies.set(opts.from, reply);
}

/** Ответ бота на последнее событие (если тест его ещё не читал), иначе последнее сообщение бота в диалог. */
export async function lastBotMessage(chatId: number): Promise<{ text: string; linkButton?: { text: string; url: string } }> {
  const message = replies.get(chatId) ?? (await sentTo(chatId)).at(-1);
  replies.delete(chatId);
  if (!message) throw new Error(`Бот не писал в диалог ${chatId}`);
  const button = message.reply_markup?.inline_keyboard?.flat().find((b) => b.url);
  return { text: message.text, linkButton: button?.url ? { text: button.text, url: button.url } : undefined };
}
