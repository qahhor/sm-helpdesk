import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { testAdapter } from '@/modules/hdh/adapters/test';
import { createTestChannel, setChannelStatus } from '@/modules/hdh/api/accounts';
import { callFromTicket, receivePbxWebhook, setStaffExtension } from '@/modules/hdh/api/calls';
import { processInbound, requeueStaleInbound } from '@/modules/hdh/api/jobs';
import { replyChannelChoice } from '@/modules/hdh/api/replies';
import { INBOUND_MAX_ATTEMPTS } from '@/modules/hdh/pref';
import { MemoryPbx, scriptTestChannel, setChannelAdapterForTests, setPbxForTests, testChannelSent, webhookKeyHash } from '@/modules/hdh/testing';
import { opsAlertText } from '@/modules/hdn/api/ops';
import { dispatchOutbox, threadDeliveryStates } from '@/modules/hdn/api/outbox';
import { getAgentTicket, getTicket, postStaffMessage } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api/session';
import { clientCtx, ensureOrg, staffCtx, staffWithRole, verifiedClientFixture } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest, deliver, event, linkTestIdentity, outboxOf, post, testAccount, ticketsOfThread, uid } from './helpers/channels';
import { pools } from './helpers/db';
import { deliverWhatsApp, memoryWhatsAppPerTest, waStatus, waText, whatsappAccountRow } from './helpers/whatsapp-channel';
import { seedTwoOrgs } from './isolation/fixture';

// Учебная тревога "канал недоступен" на заглушках (ТЗ 19.20, порог "Недоступность канала": сообщение ждёт в outbox,
// сотрудник видит причину, портал работает; план C7, задача 16; решение 0276). Шаги и ожидаемые результаты по
// таблице раздела 7.1 docs/runbooks/channel-down.md, в том же порядке. Тревога на заглушках пройдена, если тест
// зелёный. Отдельные части уже проверены в channels-replies, channels-settings, channels-intake, whatsapp-channel,
// whatsapp-spend, telephony, telephony-fixes, channels-inbound-recovery и channel-outage: здесь они собраны в сценарий.

const box = channelsPerTest();
const wa = memoryWhatsAppPerTest();
let pbx: MemoryPbx;
beforeEach(() => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
});
afterEach(async () => {
  setPbxForTests(null);
  setChannelAdapterForTests('test', null);
  await pools.root.query(`delete from hdc_settings where code like 'whatsapp.%' or code = 'notify.oncall_emails'`);
});

const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

async function oncallEmails(): Promise<void> {
  await pools.root.query(`insert into hdc_settings (code, value) values ('notify.oncall_emails', '["duty@smartup24.com"]') on conflict (code) do update set value = excluded.value`);
}

// Что видит сотрудник: причина и сообщения берутся из messages/*.json, текст должен быть на всех трёх языках.
const catalogs = new Map<string, Record<string, unknown>>();
function staffSees(path: string): void {
  for (const locale of ['ru', 'uz', 'en']) {
    if (!catalogs.has(locale)) catalogs.set(locale, JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')));
    const text = path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], catalogs.get(locale));
    expect(typeof text === 'string' && text.length > 0, `${locale}: ${path}`).toBe(true);
  }
}

async function replyAs(staff: StaffContext, number: number, body: string, channelThreadId: string | null) {
  const view = await getAgentTicket(staff, number);
  if (!view) throw new Error('обращение не найдено');
  return postStaffMessage(staff, { number, body, internal: false, seenVersion: view.version, channelThreadId });
}

const outboxRow = (outboxId: string) => pools.root.query(`select status, attempts from hdn_outbox where outbox_id = $1`, [outboxId]).then((r) => r.rows[0]);
const fallbackOf = (outboxId: string) => pools.root.query(`select outbox_id, channel, status from hdn_outbox where fallback_for = $1`, [outboxId]).then((r) => r.rows);
const bodyCount = (ticketId: string, body: string) =>
  pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1 and body = $2`, [ticketId, body]).then((r) => r.rows[0].n as number);

test('шаги 1-5: канал выключен и включён, отправка отказала, отказ дольше 5 минут, канал вернулся', async () => {
  // Стенд: администратор подключил заглушку канала, клиент написал, обращение есть.
  const admin = staffCtx(await staffWithRole('admin'));
  const created = await createTestChannel(admin, { name: 'Заглушка тревоги' });
  const account = { accountId: created.accountId, key: created.webhookPath.split('/').at(-1) as string };
  const orgId = await ensureOrg('Клиент тревоги');
  const client = await verifiedClientFixture(`${uid('drill')}@example.uz`, { orgId });
  const chat = uid('chat');
  await linkTestIdentity(client.userId, chat);
  expect((await deliver(account, { chat, text: 'Не печатается чек' })).result).toBe('message');
  const [ticket] = await ticketsOfThread(account.accountId, chat);
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = $2`, [account.accountId, chat])).rows[0].thread_id as string;
  const staff = staffCtx(await staffWithRole('agent_l1'));
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const reply = (body: string, channelThreadId: string | null) => replyAs(staff, ticket.number, body, channelThreadId);
  const choice = () => replyChannelChoice(staff.actor, { ticketId: ticket.ticket_id, authorId: client.userId, lastClientFromChannel: true });
  const clientSees = async (body: string) => ((await getTicket(await clientCtx(client), ticket.number))?.messages ?? []).some((m) => m.body === body);

  // Шаг 1. Канал выключен: администратор нажимает "Выключить"; клиент пишет в канал; сотрудник открывает обращение.
  expect(await setChannelStatus(admin, { accountId: account.accountId, status: 'disabled' })).toBe(true);
  expect((await deliver(account, { chat, text: 'Пишу при выключенном канале' })).result).toBe('disabled');
  // Новое сообщение обращением не стало и в открытое обращение не попало; клиенту ссылка на портал.
  expect(await ticketsOfThread(account.accountId, chat)).toHaveLength(1);
  expect(await bodyCount(ticket.ticket_id, 'Пишу при выключенном канале')).toBe(0);
  expect((await outboxOf(account.accountId, chat)).filter((o) => o.template === 'channel_notice').map((o) => o.payload.notice)).toContain('disabled');
  // В поле "Канал" причина "канал выключен"; в выключенный канал ответ не принимается.
  const off = await choice();
  expect(off.options).toEqual([expect.objectContaining({ threadId, available: false, reason: 'account_disabled' })]);
  expect(off.defaultThreadId).toBeNull();
  staffSees('agent.ticket.composer.channelReasons.account_disabled');
  await expect(reply('В выключенный канал', threadId)).rejects.toMatchObject({ code: 'channel_unavailable' });
  // Ответ с "Только портал" сохранён и виден клиенту в портале.
  expect(await reply('Ответ только в портале', null)).toEqual({ ok: true });
  expect(await clientSees('Ответ только в портале')).toBe(true);

  // Шаг 2. Канал включён снова: администратор нажимает "Включить"; клиент пишет.
  expect(await setChannelStatus(admin, { accountId: account.accountId, status: 'active' })).toBe(true);
  expect((await deliver(account, { chat, text: 'Канал снова работает?' })).result).toBe('message');
  // Сообщение попало в открытое обращение; канал снова выбирается по умолчанию.
  expect(await ticketsOfThread(account.accountId, chat)).toHaveLength(1);
  expect(await bodyCount(ticket.ticket_id, 'Канал снова работает?')).toBe(1);
  expect(await choice()).toMatchObject({ defaultThreadId: threadId, options: [expect.objectContaining({ threadId, available: true, reason: null })] });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);

  // Шаг 3. Отправка отказала: сотрудник отвечает в канал, заглушка отвечает временным отказом.
  const sentBefore = testChannelSent().length;
  scriptTestChannel({ kind: 'error', reason: 'timeout' });
  expect(await reply('Ответ при сбое канала', threadId)).toEqual({ ok: true });
  const row = (await outboxOf(account.accountId, chat)).find((o) => o.template === 'channel_reply');
  if (!row?.message_id) throw new Error('строки ответа в очереди нет');
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  // Ответ сохранён в обращении и виден в портале; строка очереди ждёт повтора; у ответа состояние "в очереди".
  expect(await outboxRow(row.outbox_id)).toEqual({ status: 'queued', attempts: 1 });
  expect(testChannelSent().length).toBe(sentBefore);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_messages where message_id = $1`, [row.message_id])).rows[0].n).toBe(1);
  const state = async () => (await threadDeliveryStates(staff.actor, [row.message_id as string])).get(row.message_id as string)?.status;
  expect(await state()).toBe('queued');
  staffSees('agent.ticket.delivery.states.queued');
  // Портал отвечает на другие запросы: сотрудник и клиент читают обращение.
  expect(await getAgentTicket(staff, ticket.number)).not.toBeNull();
  expect(await clientSees('Ответ при сбое канала')).toBe(true);
  // Запасное письмо поставлено, но раньше 5 минут не уходит.
  const [fallback] = await fallbackOf(row.outbox_id);
  expect(fallback).toMatchObject({ channel: 'email', status: 'queued' });
  const mails = () => box.provider.sent.filter((m) => m.idempotencyKey === fallback.outbox_id);
  expect(mails()).toHaveLength(0);

  // Шаг 4. Отказ длится дольше 5 минут.
  scriptTestChannel({ kind: 'error', reason: 'timeout' });
  await dispatchOutbox(OUTBOX, later(6), box.provider);
  // Клиенту ушло запасное письмо об ответе, один раз; строка канала продолжает ждать.
  expect(await outboxRow(row.outbox_id)).toEqual({ status: 'queued', attempts: 2 });
  expect(await fallbackOf(row.outbox_id)).toEqual([expect.objectContaining({ status: 'sent' })]);
  expect(mails()).toHaveLength(1);
  expect(mails()[0]!.message.to).toBe(client.email);
  await dispatchOutbox(OUTBOX, later(8), box.provider);
  expect(mails()).toHaveLength(1);
  expect(await state()).toBe('queued');

  // Шаг 5. Канал вернулся: заглушка снова принимает отправку.
  await dispatchOutbox(OUTBOX, later(12), box.provider);
  await dispatchOutbox(OUTBOX, later(30), box.provider);
  // Ждущее сообщение ушло один раз; второго письма нет; дублей в канале нет.
  expect(await outboxRow(row.outbox_id)).toMatchObject({ status: 'sent' });
  expect(await state()).toBe('sent');
  expect(testChannelSent().filter((s) => s.out.text === 'Ответ при сбое канала')).toHaveLength(1);
  expect(mails()).toHaveLength(1);
  const texts = testChannelSent().map((s) => s.out.text);
  expect(new Set(texts).size).toBe(texts.length);
});

test('шаг 6: предел расходов WhatsApp достигнут - причина в поле "Канал", ответ в портале и письмом, сигнал по порогу один раз', async () => {
  // Клиент с подтверждённым адресом: письмо об ответе уходит только на подтверждённый адрес.
  const client = await verifiedClientFixture(`${uid('wa')}@example.uz`, { orgId: await ensureOrg('Клиент WhatsApp') });
  await oncallEmails();
  await pools.root.query(`insert into hdc_settings (code, value) values ('whatsapp.prices', '{"service": 1}'::jsonb), ('whatsapp.monthly_limit_usd', '1'::jsonb)`);
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110461', '', 'linked', now(), 'staff')`, [client.userId]);
  const first = waText({ waId: '998901110461', name: 'Алишер Валиев' }, 'Не приходит накладная');
  expect(await deliverWhatsApp(account, first.body, [`m:${first.id}`])).toEqual(['message']);
  const [ticket] = await ticketsOfThread(account.accountId, '998901110461');
  await dispatchOutbox(OUTBOX, new Date(), box.provider);

  // Платные доставки за месяц дошли до предела в 1 доллар; ещё одна доставка сверх предела.
  for (const id of ['wamid.drill.1', 'wamid.drill.2'])
    await deliverWhatsApp(account, waStatus(id, 'delivered', { recipient_id: '998901110461', pricing: { billable: true, category: 'service' } }), [`s:${id}:delivered`]);
  // Сигнал whatsapp_spend: по одному разу на порог 80% и 100%, повтор после предела новых сигналов не даёт.
  const spend = box.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-whatsapp_spend-'));
  expect(spend).toHaveLength(2);
  expect(new Set(spend.map((m) => m.idempotencyKey)).size).toBe(2);
  expect(spend.filter((m) => m.message.text.includes(opsAlertText({ code: 'whatsapp_spend', count: 100 })))).toHaveLength(1);
  for (const m of spend) {
    expect(m.message.to).toBe('duty@smartup24.com');
    for (const secret of ['998901110461', 'Алишер', 'Не приходит накладная']) expect(m.message.text).not.toContain(secret);
  }

  // Сотрудник отвечает: в поле "Канал" причина о пределе, по умолчанию "Только портал".
  const care = staffCtx(await staffWithRole('care'));
  const choice = await replyChannelChoice(care.actor, { ticketId: ticket.ticket_id, authorId: ticket.author_id, lastClientFromChannel: true });
  expect(choice.options).toEqual([expect.objectContaining({ channel: 'whatsapp', available: false, reason: 'spend_limit' })]);
  expect(choice.defaultThreadId).toBeNull();
  staffSees('agent.ticket.composer.channelReasons.spend_limit');
  const waBefore = wa.api.sent.length;
  expect(await replyAs(care, ticket.number, 'Накладная отправлена повторно', null)).toEqual({ ok: true });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  // Ответ остался в портале, клиенту ушло письмо, в WhatsApp ничего не ушло.
  expect(((await getTicket(await clientCtx(client), ticket.number))?.messages ?? []).map((m) => m.body)).toContain('Накладная отправлена повторно');
  const mails = (
    await pools.root.query(
      `select o.outbox_id, o.status from hdn_outbox o join hdt_ticket_messages m on m.message_id = o.message_id where m.ticket_id = $1 and m.body = $2 and o.channel = 'email'`,
      [ticket.ticket_id, 'Накладная отправлена повторно'],
    )
  ).rows;
  expect(mails).toEqual([expect.objectContaining({ status: 'sent' })]);
  expect(box.provider.sent.filter((m) => m.idempotencyKey === mails[0].outbox_id).map((m) => m.message.to)).toEqual([client.email]);
  expect(wa.api.sent.length).toBe(waBefore);
  expect(box.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-whatsapp_spend-'))).toHaveLength(2);
});

async function pbxAccountRow(): Promise<{ accountId: string; key: string }> {
  const key = randomBytes(32).toString('base64url');
  const r = await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config) values ('pbx', 'АТС', $1, 'ONLINEPBX_API_KEY', $2) returning account_id`, [
    webhookKeyHash(key),
    JSON.stringify({ domain: 'smartup.onpbx.ru', allowedIps: [], originate: true }),
  ]);
  return { accountId: r.rows[0].account_id as string, key };
}

/** Событие АТС вебхуком и разбор задачей channel.inbound. */
async function deliverPbx(account: { accountId: string; key: string }, body: Record<string, unknown>): Promise<void> {
  const res = await receivePbxWebhook(
    new Request(`http://localhost:3000/api/webhooks/telephony/${account.key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    account.key,
  );
  expect(res.status).toBe(200);
  const rows = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and processed_on is null order by received_on`, [account.accountId])).rows;
  for (const row of rows) await processInbound(CHANNEL_SYSTEM, row.inbound_id as string);
}

test('шаг 7: АТС недоступна - сотрудник видит причину, портал работает, зависшие звонки закрывает обход', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const account = await pbxAccountRow();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110471', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  await setStaffExtension(admin, { userId: f.l1.userId, extension: '177' });
  const l1 = staffCtx(f.l1);
  const number = f.tickets.aOrg.number;

  // Звонок из обращения при отказе АТС: "АТС не смогла начать звонок".
  pbx.failOriginate = true;
  await expect(callFromTicket(l1, number)).rejects.toMatchObject({ code: 'call_failed' });
  staffSees('agent.calls.result.call_failed');
  // АТС выключена: "АТС не подключена или выключена".
  expect(await setChannelStatus(admin, { accountId: account.accountId, status: 'disabled' })).toBe(true);
  await expect(callFromTicket(l1, number)).rejects.toMatchObject({ code: 'pbx_off' });
  staffSees('agent.calls.result.pbx_off');
  // Портал работает: обращение открывается, ответ сохраняется.
  expect(await replyAs(l1, number, 'Перезвоним, как только АТС заработает', null)).toEqual({ ok: true });
  expect(await bodyCount(f.tickets.aOrg.ticketId, 'Перезвоним, как только АТС заработает')).toBe(1);

  // АТС снова включена, начались два звонка, затем события АТС перестали приходить.
  expect(await setChannelStatus(admin, { accountId: account.accountId, status: 'active' })).toBe(true);
  const nowS = () => Math.floor(Date.now() / 1000);
  const inbound = (ev: string, uuid: string, caller: string) => ({ event: ev, uuid, direction: 'inbound', caller, callee: '177', date: nowS() });
  pbx.known.add('call-drill-1');
  pbx.known.add('call-drill-2');
  await deliverPbx(account, inbound('call-start', 'call-drill-1', '+998901110472'));
  await deliverPbx(account, inbound('call-start', 'call-drill-2', '+998901110471'));
  await deliverPbx(account, inbound('call-answered', 'call-drill-2', '+998901110471'));
  const call = (uuid: string) => pools.root.query(`select status, ended_on from hdh_calls where external_call_id = $1`, [uuid]).then((r) => r.rows[0]);
  expect((await call('call-drill-1')).status).toBe('ringing');
  expect((await call('call-drill-2')).status).toBe('answered');

  // Время идёт: звонок без ответа старше 10 минут, разговор без завершения старше 4 часов. Ежеминутный обход их закрывает.
  await pools.root.query(`update hdh_calls set started_on = started_on - interval '11 minutes' where external_call_id = 'call-drill-1'`);
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  expect((await call('call-drill-1')).status).toBe('missed');
  expect((await call('call-drill-2')).status).toBe('answered');
  await pools.root.query(`update hdh_calls set started_on = started_on - interval '5 hours', answered_on = answered_on - interval '5 hours' where external_call_id = 'call-drill-2'`);
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  expect(await call('call-drill-2')).toMatchObject({ status: 'ended', ended_on: expect.any(Date) });
});

test('шаг 8: разбор события канала падает все попытки - итог failed и сигнал channel_inbound_failed без персональных данных, один раз', async () => {
  await oncallEmails();
  const account = await testAccount();
  const chat = uid('chat');
  const raw = event({ chat, name: 'Алишер Валиев', text: 'Секретный текст клиента' });
  expect((await post(account.key, raw)).status).toBe(200);
  const inboundId = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, raw.id])).rows[0].inbound_id as string;
  // Разбор падает на каждой попытке.
  setChannelAdapterForTests('test', {
    ...testAdapter,
    parse() {
      throw new Error('разбор: сбой');
    },
  });
  for (let attempt = 1; attempt <= INBOUND_MAX_ATTEMPTS; attempt++) await expect(processInbound(CHANNEL_SYSTEM, inboundId)).rejects.toThrow('разбор: сбой');
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('failed');
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('failed');
  expect((await pools.root.query(`select result from hdh_inbound where inbound_id = $1`, [inboundId])).rows[0].result).toBe('failed');
  const alerts = box.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-channel_inbound_failed-'));
  expect(alerts).toHaveLength(1);
  expect(alerts[0]!.message.to).toBe('duty@smartup24.com');
  expect(alerts[0]!.message.text).toContain(opsAlertText({ code: 'channel_inbound_failed', count: 1 }));
  for (const secret of ['Секретный текст', 'Алишер', chat]) expect(alerts[0]!.message.text).not.toContain(secret);
  expect(await ticketsOfThread(account.accountId, chat)).toEqual([]);
});
