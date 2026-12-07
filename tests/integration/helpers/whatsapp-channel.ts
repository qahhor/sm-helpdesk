import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect } from 'vitest';
import { processInbound } from '@/modules/hdh/api/jobs';
import { receiveChannelWebhook } from '@/modules/hdh/api/webhook';
import { MemoryWhatsApp, setWhatsAppForTests, signatureOf, webhookKeyHash } from '@/modules/hdh/testing';
import { CHANNEL_SYSTEM } from './channels';
import { pools } from './db';

// Номер WhatsApp на общем приёме каналов (веха C5): аккаунт whatsapp_number, вебхуки Cloud API с подписью секретом
// приложения заглушки, разбор задачей channel.inbound.

export const PHONE_NUMBER_ID = '100200300400';

export function memoryWhatsAppPerTest(): { readonly api: MemoryWhatsApp } {
  const box = { api: new MemoryWhatsApp() };
  beforeEach(() => {
    box.api = new MemoryWhatsApp();
    setWhatsAppForTests(box.api);
  });
  afterEach(() => setWhatsAppForTests(null));
  return box;
}

export async function whatsappAccountRow(status: 'active' | 'disabled' = 'active'): Promise<{ accountId: string; key: string }> {
  const key = randomBytes(32).toString('base64url');
  const r = await pools.root.query(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, status, config) values ('whatsapp_number', '+998 71 200 00 00', $1, 'WHATSAPP_ACCESS_TOKEN', $2, $3) returning account_id`,
    [webhookKeyHash(key), status, JSON.stringify({ phoneNumberId: PHONE_NUMBER_ID, wabaId: '900800700' })],
  );
  return { accountId: r.rows[0].account_id as string, key };
}

let serial = Math.floor(Date.now() / 1000) % 1_000_000;
const nextId = () => `wamid.test.${++serial}`;
const now = () => String(Math.floor(Date.now() / 1000));

export type WaFrom = { waId: string; name?: string };

/** Тело вебхука Cloud API с сообщениями и состояниями. */
export function waBody(value: { messages?: unknown[]; statuses?: unknown[]; contacts?: unknown[] }): Record<string, unknown> {
  return { object: 'whatsapp_business_account', entry: [{ id: '900800700', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '998712000000', phone_number_id: PHONE_NUMBER_ID }, ...value } }] }] };
}

export function waText(from: WaFrom, text: string): { id: string; body: Record<string, unknown> } {
  const id = nextId();
  return { id, body: waBody({ contacts: [{ wa_id: from.waId, profile: { name: from.name ?? 'Клиент' } }], messages: [{ from: from.waId, id, timestamp: now(), type: 'text', text: { body: text } }] }) };
}

export function waButton(from: WaFrom, data: string): { id: string; body: Record<string, unknown> } {
  const id = nextId();
  return { id, body: waBody({ contacts: [{ wa_id: from.waId }], messages: [{ from: from.waId, id, timestamp: now(), type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: data, title: 'x' } } }] }) };
}

export function waStatus(messageId: string, status: 'sent' | 'delivered' | 'read' | 'failed', extra: Record<string, unknown> = {}): Record<string, unknown> {
  return waBody({ statuses: [{ id: messageId, status, timestamp: now(), recipient_id: '998901234567', ...extra }] });
}

export function postWhatsApp(key: string, body: unknown, secret: string = MemoryWhatsApp.APP_SECRET): Promise<Response> {
  const text = JSON.stringify(body);
  return receiveChannelWebhook(
    new Request(`http://localhost:3000/api/webhooks/channels/${key}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': signatureOf(text, secret) }, body: text }),
    key,
  );
}

/** Вебхук и разбор каждого события тела задачей channel.inbound. Итоги по порядку событий. */
export async function deliverWhatsApp(account: { accountId: string; key: string }, body: Record<string, unknown>, eventIds: string[]): Promise<(string | null)[]> {
  const response = await postWhatsApp(account.key, body);
  expect(response.status).toBe(200);
  const results: (string | null)[] = [];
  for (const eventId of eventIds) {
    const row = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, eventId])).rows[0];
    results.push(row ? await processInbound(CHANNEL_SYSTEM, row.inbound_id as string) : null);
  }
  return results;
}
