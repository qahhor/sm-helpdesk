import { afterEach, beforeEach, expect, test } from 'vitest';
import { processInbound } from '@/modules/hdh/api/jobs';
import { whatsappOverview } from '@/modules/hdh/api/whatsapp-admin';
import { staffCtx } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { deliverWhatsApp, memoryWhatsAppPerTest, postWhatsApp, waStatus, whatsappAccountRow } from './helpers/whatsapp-channel';

// Проверка 08.12.2026 (веха C5, CH-34, C-T10): учёт платного сообщения WhatsApp и сигнал о пределе расходов не
// теряются при сбое. Сигнал: письмо дежурным через заглушку почты.

const box = channelsPerTest();
memoryWhatsAppPerTest();
const serial = Math.floor(Date.now() / 1000) % 1_000_000;
let n = 0;
const paidId = () => `wamid.spend.${serial}.${++n}`;
const paid = (id: string) => waStatus(id, 'delivered', { recipient_id: '998901110099', pricing: { billable: true, category: 'service' } });
const spendMails = () => box.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-whatsapp_spend-'));
const settings = async (limit: number | null) => {
  await pools.root.query(`delete from hdc_settings where code like 'whatsapp.%' or code = 'notify.oncall_emails'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('whatsapp.prices', '{"service": 1}'::jsonb), ('notify.oncall_emails', '["duty@smartup24.com"]')`);
  if (limit !== null) await pools.root.query(`insert into hdc_settings (code, value) values ('whatsapp.monthly_limit_usd', $1::jsonb)`, [String(limit)]);
};
const usage = async (accountId: string) => (await pools.root.query(`select count from hdh_channel_usage where account_id = $1`, [accountId])).rows;

beforeEach(() => settings(null));
afterEach(() => pools.root.query(`delete from hdc_settings where code like 'whatsapp.%' or code = 'notify.oncall_emails'`));

test('одно платное сообщение пересекает 80% и 100%: два сигнала с разными ключами; предел поднят и достигнут снова: новые сигналы', async () => {
  await settings(1);
  const account = await whatsappAccountRow();
  const one = paidId();
  await deliverWhatsApp(account, paid(one), [`s:${one}:delivered`]);
  const first = spendMails();
  expect(first).toHaveLength(2);
  expect(new Set(first.map((m) => m.idempotencyKey)).size).toBe(2);
  expect(first.map((m) => (m.message.text.includes('80%') ? 80 : m.message.text.includes('100%') ? 100 : 0)).sort((a, b) => a - b)).toEqual([80, 100]);

  // Предел поднят до 3 долларов: 2 доллара это меньше 80%, сигнала нет; 3 доллара снова дают оба порога.
  await pools.root.query(`update hdc_settings set value = '3'::jsonb where code = 'whatsapp.monthly_limit_usd'`);
  const two = paidId();
  await deliverWhatsApp(account, paid(two), [`s:${two}:delivered`]);
  expect(spendMails()).toHaveLength(2);
  const three = paidId();
  await deliverWhatsApp(account, paid(three), [`s:${three}:delivered`]);
  const all = spendMails();
  expect(all).toHaveLength(4);
  expect(new Set(all.map((m) => m.idempotencyKey)).size).toBe(4);
  // Тот же порог того же предела второй раз за месяц не сигналит.
  const four = paidId();
  await deliverWhatsApp(account, paid(four), [`s:${four}:delivered`]);
  expect(spendMails()).toHaveLength(4);
});

test('сигнал о пределе не отправился: задача падает и при повторе отправляет его, учёт не удваивается', async () => {
  await settings(1);
  const account = await whatsappAccountRow();
  const id = paidId();
  box.provider.failSends(new Error('почта недоступна'));
  expect((await postWhatsApp(account.key, paid(id))).status).toBe(200);
  const inboundId = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, `s:${id}:delivered`])).rows[0].inbound_id as string;
  await expect(processInbound(CHANNEL_SYSTEM, inboundId)).rejects.toThrow();
  expect(spendMails()).toHaveLength(0);
  box.provider.failSends(null);
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('delivery');
  expect(spendMails()).toHaveLength(2);
  expect(await usage(account.accountId)).toEqual([{ count: 1 }]);
});

test('запись счётчика упала: повтор задачи считает сообщение один раз, повтор после успеха не удваивает', async () => {
  const account = await whatsappAccountRow();
  // Строка месяца на границе целого: прибавление единицы падает (сбой записи счётчика).
  await pools.root.query(`insert into hdh_channel_usage (account_id, month, category, count, est_cost) values ($1, date_trunc('month', now() at time zone 'utc')::date, 'service', 2147483647, 0)`, [account.accountId]);
  const id = paidId();
  expect((await postWhatsApp(account.key, paid(id))).status).toBe(200);
  const inboundId = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, `s:${id}:delivered`])).rows[0].inbound_id as string;
  await expect(processInbound(CHANNEL_SYSTEM, inboundId)).rejects.toThrow();
  await pools.root.query(`update hdh_channel_usage set count = 0, est_cost = 0 where account_id = $1`, [account.accountId]);
  // Повтор задачи после сбоя.
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('delivery');
  expect(await usage(account.accountId)).toEqual([{ count: 1 }]);
  // Строка снова не разобрана (сбой после учёта): второй раз сообщение не считается.
  await pools.root.query(`update hdh_inbound set processed_on = null, result = null where inbound_id = $1`, [inboundId]);
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('delivery');
  expect(await usage(account.accountId)).toEqual([{ count: 1 }]);
});

test('расходы WhatsApp в настройках: секунды расшифровки голосовых не выводятся строкой расходов (проверка C7, С3)', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  const month = `date_trunc('month', now() at time zone 'UTC')::date`;
  await pools.root.query(`insert into hdh_channel_usage (account_id, month, category, count, est_cost) values ($1, ${month}, 'service', 3, '0.0300'), ($1, ${month}, 'transcription', 95, '0')`, [account.accountId]);
  const overview = await whatsappOverview(staffCtx(f.adminStaff));
  expect(overview.usage.map((row) => row.category)).toEqual(['service']);
  expect(overview.spent).toBeCloseTo(0.03);
});
