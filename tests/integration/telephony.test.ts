import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { processInbound } from '@/modules/hdh/api/jobs';
import { bindCall, callForNewTicket, callFromTicket, canCallFromTicket, listCalls, myCallCard, receivePbxWebhook, setStaffExtension } from '@/modules/hdh/api/calls';
import { callCardResponse } from '@/modules/hdh/api/call-card-http';
import { MemoryPbx, setPbxForTests, webhookKeyHash } from '@/modules/hdh/testing';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { staffCtx, staffWithRole } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C6 (ТЗ 19.11, 19.12 SC6 и SC7, CH-06, CH-46, CH-47, CH-48, CH-51; C-T1, C-T2, C-T4; решение 0271): события АТС
// на общем приёме каналов, карточка звонка у сотрудника с этим внутренним номером, разбор после разговора,
// пропущенный звонок и звонок из обращения на заглушке АТС.

channelsPerTest();
let pbx: MemoryPbx;
beforeEach(() => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
});
afterEach(() => setPbxForTests(null));

async function pbxAccount(config: Record<string, unknown> = { domain: 'smartup.onpbx.ru', allowedIps: [], originate: true }): Promise<{ accountId: string; key: string }> {
  const key = randomBytes(32).toString('base64url');
  const r = await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config) values ('pbx', 'АТС', $1, 'ONLINEPBX_API_KEY', $2) returning account_id`, [
    webhookKeyHash(key),
    JSON.stringify(config),
  ]);
  return { accountId: r.rows[0].account_id as string, key };
}

const nowS = () => Math.floor(Date.now() / 1000);

function post(key: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Response> {
  return receivePbxWebhook(
    new Request(`http://localhost:3000/api/webhooks/telephony/${key}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    key,
  );
}

/** Событие АТС вебхуком и разбор задачей channel.inbound. */
async function deliver(account: { accountId: string; key: string }, body: Record<string, unknown>): Promise<string | null> {
  expect((await post(account.key, body)).status).toBe(200);
  const rows = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and processed_on is null order by received_on`, [account.accountId])).rows;
  let result: string | null = null;
  for (const row of rows) result = await processInbound(CHANNEL_SYSTEM, row.inbound_id as string);
  return result;
}

const incoming = (uuid: string, caller: string, extra: Record<string, unknown> = {}) => ({ event: 'call-start', uuid, direction: 'inbound', caller, callee: '712000000', date: nowS(), ...extra });

async function call(uuid: string) {
  return (await pools.root.query(`select * from hdh_calls where external_call_id = $1`, [uuid])).rows[0];
}

test('вебхук: чужой ключ и чужой адрес отклоняются одинаково; неподтверждённый звонок не пишется; повтор без дублей; ссылки на запись нет (C-T1, C-T2)', async () => {
  const account = await pbxAccount({ domain: 'smartup.onpbx.ru', allowedIps: ['203.0.113.10'], originate: false });
  const body = incoming('call-a1', '998901110201');
  expect((await post('x'.repeat(43), body)).status).toBe(404);
  expect((await post(account.key, body, { 'x-forwarded-for': '198.51.100.7' })).status).toBe(404);
  // АТС не знает такого звонка: обратная проверка отказывает, строки звонка нет.
  expect((await post(account.key, body, { 'x-forwarded-for': '203.0.113.10' })).status).toBe(200);
  const [row] = (await pools.root.query(`select inbound_id, raw from hdh_inbound where account_id = $1`, [account.accountId])).rows;
  expect(await processInbound(CHANNEL_SYSTEM, row.inbound_id as string)).toBe('ignored');
  expect(await call('call-a1')).toBeUndefined();
  // Звонок есть в АТС: строка одна, повтор события не создаёт второй; ссылка на запись в сыром событии не хранится.
  pbx.known.add('call-a2');
  const end = { event: 'call-end', uuid: 'call-a2', direction: 'inbound', caller: '998901110202', callee: '101', date: nowS(), call_duration: '20', dialog_duration: '0', download_url: 'https://records.example/1.mp3' };
  for (let i = 0; i < 2; i++) expect((await post(account.key, end, { 'x-forwarded-for': '203.0.113.10' })).status).toBe(200);
  const raws = (await pools.root.query(`select raw from hdh_inbound where external_event_id like 'c:call-a2:%'`)).rows;
  expect(raws).toHaveLength(1);
  expect(JSON.stringify(raws[0].raw)).not.toContain('records.example');
  // Старое событие (больше суток) ничего не создаёт.
  pbx.known.add('call-a3');
  await post(account.key, incoming('call-a3', '998901110203', { date: nowS() - 2 * 86_400 }), { 'x-forwarded-for': '203.0.113.10' });
  const old = (await pools.root.query(`select inbound_id from hdh_inbound where external_event_id = 'c:call-a3:start'`)).rows[0];
  expect(await processInbound(CHANNEL_SYSTEM, old.inbound_id as string)).toBe('stale');
});

test('АТС без обратной проверки: звонок принимается, только если заданы адреса АТС (решение 0271, ответ 3)', async () => {
  pbx.confirms = false;
  const open = await pbxAccount({ domain: 'smartup.onpbx.ru', allowedIps: [], originate: false });
  expect(await deliver(open, incoming('call-b1', '998901110211'))).toBe('ignored');
  await pools.root.query(`update hdh_accounts set config = jsonb_set(config, '{allowedIps}', '["203.0.113.10"]') where account_id = $1`, [open.accountId]);
  expect((await post(open.key, incoming('call-b2', '998901110212'), { 'x-forwarded-for': '203.0.113.10' })).status).toBe(200);
  const row = (await pools.root.query(`select inbound_id from hdh_inbound where external_event_id = 'c:call-b2:start'`)).rows[0];
  expect(await processInbound(CHANNEL_SYSTEM, row.inbound_id as string)).toBe('message');
  expect((await call('call-b2')).status).toBe('ringing');
});

test('SC6: карточка у сотрудника с этим внутренним номером, подсказка "личность не подтверждена", разбор к обращению с итогом (CH-46, CH-47)', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110221', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  await setStaffExtension(staffCtx(f.adminStaff), { userId: f.l1.userId, extension: '101' });
  pbx.known.add('call-c1');
  await deliver(account, incoming('call-c1', '+998 90 111 02 21'));
  await deliver(account, { event: 'call-user-start', uuid: 'call-c1', direction: 'inbound', caller: '998901110221', callee: '101', date: nowS() });
  const l1 = staffCtx(f.l1);
  const card = await myCallCard(l1);
  expect(card).toMatchObject({ status: 'ringing', direction: 'in', number: '+998 90 *** ** 21', hint: { userId: f.aUser.userId, orgId: f.orgA.orgId } });
  expect(card!.tickets.map((t) => t.number)).toContain(f.tickets.aOrg.number);
  // Карточка обычным запросом к обработчику (план IMP2, решение 3): те же поля строками, без идентификаторов людей.
  const viaHttp = await callCardResponse(l1, cardRequest());
  expect(viaHttp.status).toBe(200);
  expect(viaHttp.headers.get('cache-control')).toContain('no-store');
  expect(await viaHttp.json()).toMatchObject({ callId: card!.callId, status: 'ringing', number: '+998 90 *** ** 21', startedOn: card!.startedOn.toISOString(), hint: { name: card!.hint!.name, orgName: card!.hint!.orgName } });
  // Звонок на чужом внутреннем номере коллега не видит.
  expect(await myCallCard(staffCtx(f.care))).toBeNull();
  expect(await (await callCardResponse(staffCtx(f.care), cardRequest())).json()).toBeNull();
  await deliver(account, { event: 'call-answered', uuid: 'call-c1', direction: 'inbound', caller: '998901110221', callee: '101', date: nowS() });
  await deliver(account, { event: 'call-end', uuid: 'call-c1', direction: 'inbound', caller: '998901110221', callee: '101', date: nowS(), call_duration: '260', dialog_duration: '252' });
  expect(await call('call-c1')).toMatchObject({ status: 'ended', duration_s: 252, staff_user_id: f.l1.userId });
  // После разговора карточка ещё видна: звонок не разобран.
  const after = await myCallCard(l1);
  expect(after?.status).toBe('ended');
  expect(await bindCall(l1, { callId: after!.callId, ticketNumber: f.tickets.aOrg.number, summary: 'Объяснил, как перезапустить печать.' })).toEqual({ number: f.tickets.aOrg.number });
  const ticketId = f.tickets.aOrg.ticketId;
  expect((await pools.root.query(`select kind, is_internal, payload from hdt_ticket_events where ticket_id = $1 and kind = 'call'`, [ticketId])).rows).toEqual([
    { kind: 'call', is_internal: true, payload: { direction: 'in', durationS: 252, extension: '101' } },
  ]);
  expect((await pools.root.query(`select body, is_internal, source from hdt_ticket_messages where ticket_id = $1 and source = 'phone'`, [ticketId])).rows).toEqual([
    { body: 'Объяснил, как перезапустить печать.', is_internal: true, source: 'phone' },
  ]);
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'ticket.call_added' and object_id = $1`, [ticketId])).rows[0].n).toBe(1);
  // Разобранный звонок второй раз не разбирается, карточка закрылась.
  await expect(bindCall(l1, { callId: after!.callId, notClient: true })).rejects.toMatchObject({ code: 'already_bound' });
  expect(await myCallCard(l1)).toBeNull();
});

test('"Не клиент": звонок закрыт без обращения, запись в журнале', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  await setStaffExtension(staffCtx(f.adminStaff), { userId: f.l1.userId, extension: '102' });
  pbx.known.add('call-d1');
  await deliver(account, incoming('call-d1', '998901110231', { callee: '102' }));
  await deliver(account, { event: 'call-user-start', uuid: 'call-d1', direction: 'inbound', caller: '998901110231', callee: '102', date: nowS() });
  const card = await myCallCard(staffCtx(f.l1));
  expect(card?.hint).toBeNull();
  // Во время звонка разбора нет: длительность ещё неизвестна.
  await expect(bindCall(staffCtx(f.l1), { callId: card!.callId, notClient: true })).rejects.toMatchObject({ code: 'call_in_progress' });
  await deliver(account, { event: 'call-answered', uuid: 'call-d1', direction: 'inbound', caller: '998901110231', callee: '102', date: nowS() });
  await deliver(account, { event: 'call-end', uuid: 'call-d1', direction: 'inbound', caller: '998901110231', callee: '102', date: nowS(), call_duration: '40', dialog_duration: '30' });
  await bindCall(staffCtx(f.l1), { callId: card!.callId, notClient: true });
  expect(await call('call-d1')).toMatchObject({ outcome: 'not_client', bound_by: f.l1.userId });
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'call.not_client'`)).rows[0].n).toBe(1);
});

test('SC7: пропущенный с неизвестного номера даёт обращение в "Неопознанных" со сроком перезвона; повтор за час в то же обращение; сброс раньше 5 секунд не считается (CH-48)', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  pbx.known.add('call-e1');
  const started = nowS() - 30;
  await deliver(account, incoming('call-e1', '998901110241', { date: started }));
  await deliver(account, { event: 'call-end', uuid: 'call-e1', direction: 'inbound', caller: '998901110241', callee: '712000000', date: nowS(), call_duration: '30', dialog_duration: '0' });
  const first = await call('call-e1');
  expect(first.status).toBe('missed');
  const ticket = (await pools.root.query(`select ticket_id, org_id, source, type, visibility, title, callback_sla_on, first_response_due_on from hdt_tickets where ticket_id = $1`, [first.ticket_id])).rows[0];
  expect(ticket).toMatchObject({ org_id: SERVICE_ORG_ID, source: 'phone', type: 'question', visibility: 'private', title: 'Пропущенный звонок' });
  expect(ticket.callback_sla_on).not.toBeNull();
  expect(ticket.first_response_due_on.getTime()).toBeGreaterThan(ticket.callback_sla_on.getTime());
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_events where ticket_id = $1 and kind = 'missed_call' and is_internal`, [first.ticket_id])).rows[0].n).toBe(1);
  // Второй пропущенный с того же номера: событием в то же обращение.
  pbx.known.add('call-e2');
  await deliver(account, incoming('call-e2', '998901110241', { date: nowS() - 20 }));
  await deliver(account, { event: 'call-missed', uuid: 'call-e2', direction: 'inbound', caller: '998901110241', callee: '712000000', date: nowS() });
  expect((await call('call-e2')).ticket_id).toBe(first.ticket_id);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_events where ticket_id = $1 and kind = 'missed_call'`, [first.ticket_id])).rows[0].n).toBe(2);
  const staff = staffCtx(f.l1);
  const callbacks = await listCalls(staff, { filter: 'callback', q: '41' });
  expect(callbacks.counts).toMatchObject({ all: 2, missed: 2, callback: 1, unbound: 0 });
  expect(callbacks.rows).toHaveLength(1);
  expect(callbacks.rows[0]).toMatchObject({ number: '+998 90 *** ** 41', callback: 'pending', dueOn: ticket.first_response_due_on });
  expect((await listCalls(staff, { q: 'SUP-' + callbacks.rows[0]!.ticketNumber })).rows).toHaveLength(2);
  expect((await listCalls(staff, { q: '11' })).rows).toHaveLength(0);
  expect(await callForNewTicket(staff, first.call_id)).toBeNull();
  await expect(bindCall(staff, { callId: first.call_id, ticketNumber: f.tickets.aOrg.number })).rejects.toMatchObject({ code: 'already_bound' });
  await pools.root.query('update hdt_tickets set first_responded_on=now() where ticket_id=$1', [first.ticket_id]);
  expect((await listCalls(staff, { filter: 'callback' })).rows).toHaveLength(0);
  expect((await listCalls(staff, { filter: 'missed' })).rows[0]?.callback).toBe('responded');
  // Сброшен через 2 секунды: пропущен, но без обращения.
  pbx.known.add('call-e3');
  await deliver(account, incoming('call-e3', '998901110243', { date: nowS() - 2 }));
  await deliver(account, { event: 'call-end', uuid: 'call-e3', direction: 'inbound', caller: '998901110243', callee: '712000000', date: nowS(), call_duration: '2', dialog_duration: '0' });
  expect(await call('call-e3')).toMatchObject({ status: 'missed', ticket_id: null });
});

test('два пропущенных с одного номера, разобранные параллельно: одно обращение и два события (проверка HDH1, разбор по 4 задачи)', async () => {
  await seedTwoOrgs();
  const account = await pbxAccount();
  const number = '998901110251';
  for (const uuid of ['call-p1', 'call-p2']) {
    pbx.known.add(uuid);
    await deliver(account, incoming(uuid, number, { date: nowS() - 20 }));
  }
  // Завершения обоих звонков приходят разом и разбираются одновременно, как после молчания АТС.
  for (const uuid of ['call-p1', 'call-p2']) expect((await post(account.key, { event: 'call-missed', uuid, direction: 'inbound', caller: number, callee: '712000000', date: nowS() })).status).toBe(200);
  const rows = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and processed_on is null`, [account.accountId])).rows;
  expect(rows).toHaveLength(2);
  await Promise.all(rows.map((r) => processInbound(CHANNEL_SYSTEM, r.inbound_id as string)));
  const [p1, p2] = [await call('call-p1'), await call('call-p2')];
  expect(p1.ticket_id).not.toBeNull();
  expect(p2.ticket_id).toBe(p1.ticket_id);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_events where ticket_id = $1 and kind = 'missed_call'`, [p1.ticket_id])).rows[0].n).toBe(2);
});

test('событие АТС разобрано через 26 часов после приёма не устарело; присланное через сутки после звонка устарело (проверка HDH1, решение 0600 п. 2)', async () => {
  const account = await pbxAccount();
  pbx.known.add('call-s1');
  const at = nowS() - 26 * 3600;
  // Принято вовремя, а фоновый процесс стоял больше суток.
  expect((await post(account.key, incoming('call-s1', '998901110261', { date: at }))).status).toBe(200);
  const inboundId = (await pools.root.query(`update hdh_inbound set received_on = to_timestamp($2) where account_id = $1 returning inbound_id`, [account.accountId, at])).rows[0].inbound_id as string;
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('message');
  expect(await call('call-s1')).toBeDefined();
  // АТС прислала событие через сутки после звонка: устарело, как раньше.
  pbx.known.add('call-s2');
  expect(await deliver(account, incoming('call-s2', '998901110262', { date: at }))).toBe('stale');
  expect(await call('call-s2')).toBeUndefined();
});

test('пропущенный от опознанного клиента с открытым обращением за сутки: событие в нём и уведомление исполнителю (CH-48)', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110251', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  // Обращение aOrg свежее остальных обращений клиента: исполнитель и изменение сейчас.
  await pools.root.query(`update hdt_tickets set modified_on = now() - interval '2 days' where author_id = $1`, [f.aUser.userId]);
  await pools.root.query(`update hdt_tickets set assignee_id = $1, modified_on = now() where ticket_id = $2`, [f.l1.userId, f.tickets.aOrg.ticketId]);
  pbx.known.add('call-f1');
  await deliver(account, incoming('call-f1', '998901110251', { date: nowS() - 15 }));
  await deliver(account, { event: 'call-missed', uuid: 'call-f1', direction: 'inbound', caller: '998901110251', callee: '712000000', date: nowS() });
  expect((await call('call-f1')).ticket_id).toBe(f.tickets.aOrg.ticketId);
  expect((await pools.root.query(`select user_id from hdn_notifications where kind = 'missed_call' and ticket_id = $1`, [f.tickets.aOrg.ticketId])).rows).toEqual([{ user_id: f.l1.userId }]);
  // Нового обращения "Пропущенный звонок" нет.
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets where source = 'phone'`)).rows[0].n).toBe(0);
});

test('звонок из обращения: АТС звонит сотруднику и клиенту, звонок привязан к обращению сам (CH-51, SC7 шаг 3)', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110261', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  const l1 = staffCtx(f.l1);
  // Без внутреннего номера кнопки нет.
  expect(await canCallFromTicket(l1)).toBe(false);
  await setStaffExtension(staffCtx(f.adminStaff), { userId: f.l1.userId, extension: '103' });
  expect(await canCallFromTicket(l1)).toBe(true);
  await callFromTicket(l1, f.tickets.aOrg.number);
  expect(pbx.originated).toEqual([{ domain: 'smartup.onpbx.ru', extension: '103', number: '+998901110261' }]);
  // Первое событие исходящего присоединяется к строке звонка, завершение даёт событие "звонок" в обращении.
  await deliver(account, { event: 'call-start', uuid: 'call-g1', direction: 'outbound', caller: '103', callee: '998901110261', date: nowS() });
  await deliver(account, { event: 'call-answered', uuid: 'call-g1', direction: 'outbound', caller: '103', callee: '998901110261', date: nowS() });
  await deliver(account, { event: 'call-end', uuid: 'call-g1', direction: 'outbound', caller: '103', callee: '998901110261', date: nowS(), call_duration: '70', dialog_duration: '61' });
  expect(await call('call-g1')).toMatchObject({ direction: 'out', ticket_id: f.tickets.aOrg.ticketId, outcome: 'ticket', status: 'ended', duration_s: 61 });
  expect((await pools.root.query(`select payload from hdt_ticket_events where ticket_id = $1 and kind = 'call'`, [f.tickets.aOrg.ticketId])).rows).toEqual([{ payload: { direction: 'out', durationS: 61, extension: '103' } }]);
  // АТС не поддерживает звонок из портала: понятная ошибка, строка закрыта.
  pbx.canOriginate = false;
  await expect(callFromTicket(l1, f.tickets.aOrg.number)).rejects.toMatchObject({ code: 'call_unavailable' });
  // Раздел "Звонки": свой звонок в отборе "мои".
  const mine = await listCalls(l1, { filter: 'mine' });
  expect(mine.rows.map((r) => r.ticketNumber)).toContain(f.tickets.aOrg.number);
  expect((await listCalls(staffCtx(f.care), { filter: 'mine' })).rows).toHaveLength(0);
});

// --- Правки по проверке C6 ---

test('повтор задачи доделывает пропущенный; завершение с разговором не пропущенный, даже если ответ ещё не разобран', async () => {
  await seedTwoOrgs();
  const account = await pbxAccount();
  // Сбой после фиксации "пропущен": строка без обращения. Следующее событие того же звонка доделывает обращение.
  pbx.known.add('call-h1');
  await deliver(account, incoming('call-h1', '998901110271', { date: nowS() - 40 }));
  await pools.root.query(`update hdh_calls set status = 'missed', ended_on = now() where external_call_id = 'call-h1'`);
  expect((await call('call-h1')).ticket_id).toBeNull();
  await deliver(account, { event: 'call-missed', uuid: 'call-h1', direction: 'inbound', caller: '998901110271', callee: '712000000', date: nowS() });
  expect((await call('call-h1')).ticket_id).not.toBeNull();
  // Событие ответа ещё не разобрано, а завершение с разговором 120 секунд пришло: звонок завершён, обращения нет.
  pbx.known.add('call-h2');
  await deliver(account, incoming('call-h2', '998901110272', { date: nowS() - 150 }));
  await deliver(account, { event: 'call-end', uuid: 'call-h2', direction: 'inbound', caller: '998901110272', callee: '101', date: nowS(), call_duration: '150', dialog_duration: '120' });
  expect(await call('call-h2')).toMatchObject({ status: 'ended', duration_s: 120, ticket_id: null });
  // Первым пришло завершение без начала: начало звонка берётся из полной длительности.
  pbx.known.add('call-h3');
  await deliver(account, { event: 'call-end', uuid: 'call-h3', direction: 'inbound', caller: '998901110273', callee: '712000000', date: nowS(), call_duration: '25', dialog_duration: '0' });
  const h3 = await call('call-h3');
  expect(h3.status).toBe('missed');
  expect(Math.round((h3.ended_on.getTime() - h3.started_on.getTime()) / 1000)).toBe(25);
  expect(h3.ticket_id).not.toBeNull();
});

test('адреса АТС сравниваются как адреса: IPv4 внутри IPv6 совпадает', async () => {
  const account = await pbxAccount({ domain: 'smartup.onpbx.ru', allowedIps: ['203.0.113.10'], originate: false });
  expect((await post(account.key, incoming('call-i1', '998901110281'), { 'x-forwarded-for': '::ffff:203.0.113.10' })).status).toBe(200);
  expect((await post(account.key, incoming('call-i2', '998901110282'), { 'x-forwarded-for': '203.0.113.11' })).status).toBe(404);
});

test('внутренний номер: занятый называется, не сотруднику линии не задаётся; итог к звонку из обращения дописывается', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  const admin = staffCtx(f.adminStaff);
  await setStaffExtension(admin, { userId: f.l1.userId, extension: '105' });
  await expect(setStaffExtension(admin, { userId: f.care.userId, extension: '105' })).rejects.toMatchObject({ code: 'extension_taken' });
  await expect(setStaffExtension(admin, { userId: f.aUser.userId, extension: '106' })).rejects.toMatchObject({ code: 'invalid_input' });
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110291', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  const l1 = staffCtx(f.l1);
  await callFromTicket(l1, f.tickets.aOrg.number);
  await deliver(account, { event: 'call-start', uuid: 'call-j1', direction: 'outbound', caller: '105', callee: '998901110291', date: nowS() });
  await deliver(account, { event: 'call-end', uuid: 'call-j1', direction: 'outbound', caller: '105', callee: '998901110291', date: nowS(), call_duration: '50', dialog_duration: '44' });
  const card = await myCallCard(l1);
  expect(card).toMatchObject({ outcome: 'ticket', needsSummary: true, ticketNumber: f.tickets.aOrg.number });
  await expect(bindCall(l1, { callId: card!.callId, ticketNumber: 2_147_483_647, summary: 'Не тот номер' })).rejects.toMatchObject({ code: 'already_bound' });
  await bindCall(l1, { callId: card!.callId, ticketNumber: f.tickets.aOrg.number, summary: 'Перезвонил, договорились об обновлении.' });
  expect((await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and source = 'phone'`, [f.tickets.aOrg.ticketId])).rows).toEqual([{ body: 'Перезвонил, договорились об обновлении.' }]);
  expect(await myCallCard(l1)).toBeNull();
  // Событие исходящего от имени сотрудника, который звонил.
  expect((await pools.root.query(`select actor_type, actor_id from hdt_ticket_events where ticket_id = $1 and kind = 'call'`, [f.tickets.aOrg.ticketId])).rows).toEqual([{ actor_type: 'staff', actor_id: f.l1.userId }]);
  // В разделе "Звонки" номер частично.
  expect((await listCalls(l1, { filter: 'mine' })).rows[0]?.number).toBe('+998 90 *** ** 91');
});

const cardRequest = (site = 'same-origin') => new Request('http://localhost:3000/api/agent/call-card', { headers: { 'sec-fetch-site': site } });

test('карточка звонка обработчиком: без сессии 401, с чужого сайта 403, не сотруднику линии 403, без звонка null', async () => {
  const f = await seedTwoOrgs();
  expect((await callCardResponse(null, cardRequest())).status).toBe(401);
  expect((await callCardResponse(staffCtx(f.l1), cardRequest('cross-site'))).status).toBe(403);
  expect((await callCardResponse(staffCtx(await staffWithRole('product')), cardRequest())).status).toBe(403);
  const none = await callCardResponse(staffCtx(f.l1), cardRequest());
  expect(none.status).toBe(200);
  expect(await none.json()).toBeNull();
});

test('журнал звонков фильтрует до страниц и не теряет 51-й звонок при одинаковом времени', async () => {
  const f = await seedTwoOrgs();
  const { accountId } = await pbxAccount();
  const ctx = staffCtx(f.l1);
  await pools.root.query(
    `insert into hdh_calls (account_id,external_call_id,direction,client_number,extension,staff_user_id,status,started_on)
     select $1, 'ux-' || n, case when n=1 then 'out' else 'in' end, '+998901110277', '105', $2,
       case when n <= 2 then 'missed' else 'ended' end, now() - interval '2 days'
     from generate_series(1,52) n`, [accountId, f.l1.userId],
  );
  const first = await listCalls(ctx, { q: '105', filter: 'mine' });
  const next = await listCalls(ctx, { q: '105', filter: 'mine', page: 2 });
  expect(first.counts).toMatchObject({ all: 52, mine: 52, unbound: 50, missed: 1, callback: 0 });
  expect(first.hasMore).toBe(true);
  expect(next.hasMore).toBe(false);
  expect(new Set([...first.rows, ...next.rows].map((item) => item.callId)).size).toBe(52);
  expect((await listCalls(ctx, { days: 1 })).rows).toHaveLength(0);
  expect((await listCalls(ctx, { days: 7, direction: 'out' })).rows).toHaveLength(1);
  expect((await listCalls(ctx, { q: '77' })).counts.all).toBe(52);
  expect((await listCalls(ctx, { q: '02' })).rows).toHaveLength(0);
});
