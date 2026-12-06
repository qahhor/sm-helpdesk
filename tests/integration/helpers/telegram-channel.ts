import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { processInbound } from '@/modules/hdh/api/jobs';
import { receiveChannelWebhook } from '@/modules/hdh/api/webhook';
import { webhookKeyHash } from '@/modules/hdh/testing';
import { MemoryTelegramBot } from '@/modules/hdn/testing';
import { CHANNEL_SYSTEM } from './channels';
import { pools } from './db';

// Клиентский бот Telegram на общем приёме каналов (веха C1): аккаунт telegram_bot, обновления Bot API с секретом
// вебхука бота в памяти, разбор задачей channel.inbound.

export async function telegramAccountRow(status: 'active' | 'disabled' = 'active'): Promise<{ accountId: string; key: string }> {
  const key = randomBytes(32).toString('base64url');
  const r = await pools.root.query(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, status, config) values ('telegram_bot', '@hub_test_bot', $1, 'TELEGRAM_BOT_TOKEN', $2, '{"username":"hub_test_bot"}') returning account_id`,
    [webhookKeyHash(key), status],
  );
  return { accountId: r.rows[0].account_id as string, key };
}

let serial = Math.floor(Date.now() / 1000) % 1_000_000;
const next = () => ++serial;

export type TgFrom = { id: number; first_name?: string; username?: string; language_code?: string };

const fromOf = (f: TgFrom) => ({ id: f.id, is_bot: false, first_name: f.first_name ?? `Клиент ${f.id}`, ...(f.username ? { username: f.username } : {}), ...(f.language_code ? { language_code: f.language_code } : {}) });

/** Сообщение в личном диалоге. extra: поля message Bot API (photo, voice, contact, reply_to_message, forward_origin). */
export function tgMessage(from: TgFrom, text: string | undefined, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const id = next();
  return {
    update_id: id,
    message: { message_id: id, from: fromOf(from), chat: { id: from.id, type: 'private' }, date: Math.floor(Date.now() / 1000), ...(text !== undefined ? { text } : {}), ...extra },
  };
}

/** Нажатие кнопки под сообщением бота. */
export function tgButton(from: TgFrom, data: string): Record<string, unknown> {
  const id = next();
  return { update_id: id, callback_query: { id: `cb${id}`, from: fromOf(from), data, message: { message_id: 1, chat: { id: from.id, type: 'private' } } } };
}

export function postTelegram(key: string, update: unknown, secret: string = MemoryTelegramBot.SECRET): Promise<Response> {
  return receiveChannelWebhook(
    new Request(`http://localhost:3000/api/webhooks/channels/${key}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
      body: JSON.stringify(update),
    }),
    key,
  );
}

/** Обновление приходит вебхуком и разбирается задачей channel.inbound. */
export async function deliverTelegram(account: { accountId: string; key: string }, update: Record<string, unknown>): Promise<{ inboundId: string; result: string | null }> {
  const response = await postTelegram(account.key, update);
  expect(response.status).toBe(200);
  const inboundId = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, String(update.update_id)])).rows[0]
    .inbound_id as string;
  return { inboundId, result: await processInbound(CHANNEL_SYSTEM, inboundId) };
}

/** Строки очереди бота для диалога с человеком. */
export async function botNotices(accountId: string, chat: number): Promise<{ template: string; payload: Record<string, unknown>; status: string; ticket_id: string | null; message_id: string | null }[]> {
  const r = await pools.root.query(
    `select o.template, o.payload, o.status, o.ticket_id, o.message_id from hdn_outbox o join hdh_threads t on t.thread_id = o.thread_id
      where t.account_id = $1 and t.external_id = $2 order by o.created_on, o.outbox_id`,
    [accountId, String(chat)],
  );
  return r.rows;
}

export const noticeKinds = async (accountId: string, chat: number) => (await botNotices(accountId, chat)).map((n) => (n.template === 'channel_notice' ? String(n.payload.notice) : n.template));
