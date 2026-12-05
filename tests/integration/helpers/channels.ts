import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect } from 'vitest';
import { createStubScanner } from '@/modules/hdc/antivirus/stub';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setScannerForTests, setStorageForTests } from '@/modules/hdc/testing';
import { processInbound } from '@/modules/hdh/api/jobs';
import { receiveChannelWebhook } from '@/modules/hdh/api/webhook';
import { enableTestChannelForTests, TEST_CHANNEL_SECRET, webhookKeyHash } from '@/modules/hdh/testing';
import { createMemoryEmailProvider, type MemoryEmailProvider, setEmailProviderForTests } from '@/modules/hdn/testing';
import { pools } from './db';

// Каналы связи в интеграционных тестах (веха C0): заглушка канала test, хранилище, антивирус, очередь задач и почта
// в памяти. Событие приходит вебхуком с секретом заглушки, затем его разбирает задача channel.inbound.

export const CHANNEL_SYSTEM = { type: 'system', job: 'channel.inbound' } as const;

export type ChannelBox = { storage: MemoryStorage; jobs: MemoryJobQueue; provider: MemoryEmailProvider };

export function channelsPerTest(): ChannelBox {
  const box = {} as ChannelBox;
  beforeEach(() => {
    enableTestChannelForTests(true);
    box.storage = new MemoryStorage();
    setStorageForTests(box.storage);
    setScannerForTests(createStubScanner());
    box.jobs = new MemoryJobQueue();
    setJobQueueForTests(box.jobs);
    box.provider = createMemoryEmailProvider();
    setEmailProviderForTests(box.provider);
  });
  afterEach(() => {
    enableTestChannelForTests(false);
    setStorageForTests(null);
    setScannerForTests(null);
    setJobQueueForTests(null);
    setEmailProviderForTests(null);
  });
  return box;
}

/** Аккаунт заглушки канала строкой в базе. key: ключ из адреса вебхука. */
export async function testAccount(status: 'active' | 'disabled' = 'active'): Promise<{ accountId: string; key: string }> {
  const key = randomBytes(32).toString('base64url');
  const r = await pools.root.query(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, status) values ('test', 'Заглушка', $1, 'TEST_CHANNEL_SECRET', $2) returning account_id`,
    [webhookKeyHash(key), status],
  );
  return { accountId: r.rows[0].account_id as string, key };
}

let serial = 0;
export const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++serial}`;

export type EventInput = {
  chat: string;
  from?: string;
  name?: string;
  text?: string;
  id?: string;
  messageId?: string;
  at?: Date;
  replyTo?: string;
  command?: { name: string; arg?: string };
  button?: string;
  file?: { id: string; name?: string; size?: number; mime?: string };
  delivery?: { messageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; reason?: string };
  kind?: 'private' | 'group';
};

export function event(e: EventInput): Record<string, unknown> {
  return {
    id: e.id ?? uid('evt'),
    ...(e.messageId ? { messageId: e.messageId } : {}),
    at: (e.at ?? new Date()).toISOString(),
    chat: { id: e.chat, kind: e.kind ?? 'private' },
    from: { id: e.from ?? e.chat, ...(e.name ? { name: e.name } : {}) },
    ...(e.text !== undefined ? { text: e.text } : {}),
    ...(e.replyTo ? { replyTo: e.replyTo } : {}),
    ...(e.command ? { command: e.command } : {}),
    ...(e.button !== undefined ? { button: e.button } : {}),
    ...(e.file ? { file: e.file } : {}),
    ...(e.delivery ? { delivery: e.delivery } : {}),
  };
}

export function post(key: string, body: unknown, headers: Record<string, string> = { 'x-hub-test-secret': TEST_CHANNEL_SECRET }): Promise<Response> {
  return receiveChannelWebhook(
    new Request(`http://localhost:3000/api/webhooks/channels/${key}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    key,
  );
}

/** Событие приходит вебхуком и разбирается задачей channel.inbound. */
export async function deliver(account: { accountId: string; key: string }, e: EventInput): Promise<{ inboundId: string; result: string | null }> {
  const raw = event(e);
  const response = await post(account.key, raw);
  expect(response.status).toBe(200);
  const inboundId = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, raw.id])).rows[0]
    .inbound_id as string;
  return { inboundId, result: await processInbound(CHANNEL_SYSTEM, inboundId) };
}

/** Сообщения бота и ответы, поставленные в очередь для диалога (по внешнему идентификатору чата). */
export async function outboxOf(accountId: string, chat: string): Promise<{ outbox_id: string; template: string; payload: Record<string, unknown>; status: string; ticket_id: string | null; message_id: string | null }[]> {
  const r = await pools.root.query(
    `select o.outbox_id, o.template, o.payload, o.status, o.ticket_id, o.message_id from hdn_outbox o join hdh_threads t on t.thread_id = o.thread_id
      where t.account_id = $1 and t.external_id = $2 order by o.created_on, o.outbox_id`,
    [accountId, chat],
  );
  return r.rows;
}

/** Привязка канала заглушки к пользователю: linked (код из портала) или phone_match. */
export async function linkTestIdentity(userId: string, externalId: string, verified: 'linked' | 'phone_match' = 'linked'): Promise<void> {
  await pools.root.query(
    `insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'test', $2, 'Клиент', $3, now(), 'messenger')`,
    [userId, externalId, verified],
  );
}

export const ticketsOfThread = (accountId: string, chat: string) =>
  pools.root
    .query(
      `select tk.ticket_id, tk.number::int as number, tk.org_id, tk.visibility, tk.source, tk.author_id, tk.sender_unconfirmed, tk.first_response_due_on
         from hdh_ticket_links l join hdh_threads t on t.thread_id = l.thread_id join hdt_tickets tk on tk.ticket_id = l.ticket_id
        where t.account_id = $1 and t.external_id = $2 order by tk.created_on`,
      [accountId, chat],
    )
    .then((r) => r.rows);

/**
 * Обращения без активности: изменены двое суток назад. Триггер служебных колонок ставит modified_on сам, поэтому
 * обновление идёт с выключенными триггерами в своей транзакции суперпользователя.
 */
export async function ageTickets(ticketIds: string[]): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query(`set local session_replication_role = replica`);
    await client.query(`update hdt_tickets set modified_on = now() - interval '2 days' where ticket_id = any($1)`, [ticketIds]);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export { randomUUID };
