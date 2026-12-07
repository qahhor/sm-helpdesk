import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { processInbound } from '@/modules/hdh/api/jobs';
import { receivePbxWebhook } from '@/modules/hdh/api/calls';
import { webhookKeyHash } from '@/modules/hdh/testing';
import { CHANNEL_SYSTEM } from './channels';
import { pools } from './db';

// Записи и расшифровка (веха C7, поток А): аккаунт АТС, события вебхуком, настройки записи строками в базе.

export const PBX_DOMAIN = 'smartup.onpbx.ru';

export async function pbxAccount(config: Record<string, unknown> = { domain: PBX_DOMAIN, allowedIps: [], originate: false }): Promise<{ accountId: string; key: string }> {
  const key = randomBytes(32).toString('base64url');
  const r = await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config) values ('pbx', 'АТС', $1, 'ONLINEPBX_API_KEY', $2) returning account_id`, [
    webhookKeyHash(key),
    JSON.stringify(config),
  ]);
  return { accountId: r.rows[0].account_id as string, key };
}

export const nowS = () => Math.floor(Date.now() / 1000);

export function postPbx(key: string, body: Record<string, unknown>): Promise<Response> {
  return receivePbxWebhook(new Request(`http://localhost:3000/api/webhooks/telephony/${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), key);
}

/** Событие АТС вебхуком и разбор задачей channel.inbound. */
export async function deliverPbx(account: { accountId: string; key: string }, body: Record<string, unknown>): Promise<void> {
  expect((await postPbx(account.key, body)).status).toBe(200);
  const rows = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and processed_on is null order by received_on`, [account.accountId])).rows;
  for (const row of rows) await processInbound(CHANNEL_SYSTEM, row.inbound_id as string);
}

/** Настройка портала строкой в базе. */
export async function setSetting(code: string, value: unknown): Promise<void> {
  await pools.root.query(`insert into hdc_settings (code, value) values ($1, $2::jsonb) on conflict (code) do update set value = excluded.value`, [code, JSON.stringify(value)]);
}

/** Завершённый разговор с записью: начало, ответ, завершение с download_url. Возвращает строку звонка. */
export async function endedCallWithRecording(account: { accountId: string; key: string }, uuid: string, url: string | null, caller = '998901110301'): Promise<{ call_id: string; [k: string]: unknown }> {
  const base = { uuid, direction: 'inbound', caller, callee: '101' };
  await deliverPbx(account, { event: 'call-start', ...base, date: nowS() - 60 });
  await deliverPbx(account, { event: 'call-answered', ...base, date: nowS() - 50 });
  await deliverPbx(account, { event: 'call-end', ...base, date: nowS(), call_duration: '60', dialog_duration: '50', ...(url ? { download_url: url } : {}) });
  return (await pools.root.query(`select * from hdh_calls where external_call_id = $1`, [uuid])).rows[0];
}

export const auditCount = async (action: string, objectId?: string): Promise<number> =>
  (await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = $1 and ($2::text is null or object_id = $2)`, [action, objectId ?? null])).rows[0].n as number;
