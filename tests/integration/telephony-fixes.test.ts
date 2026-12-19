import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { bindCall, callFromTicket, receivePbxWebhook, setStaffExtension } from '@/modules/hdh/api/calls';
import { processInbound, requeueStaleInbound } from '@/modules/hdh/api/jobs';
import { MemoryPbx, setPbxForTests, webhookKeyHash } from '@/modules/hdh/testing';
import { setStaffState } from '@/modules/hdu/api/staff-manage';
import { staffCtx } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C6, правки по повторной проверке (решение 0271): имя гостя звонка без полного номера, перезвон закрывает срок
// перезвона, событие после отказа АТС не теряется в закрытой строке, внутренний номер отключённого сотрудника,
// обход зависших звонков, одно обращение на один пропущенный звонок.

channelsPerTest();
let pbx: MemoryPbx;
beforeEach(() => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
});
afterEach(() => setPbxForTests(null));

type Account = { accountId: string; key: string };

async function pbxAccount(): Promise<Account> {
  const key = randomBytes(32).toString('base64url');
  const r = await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config) values ('pbx', 'АТС', $1, 'ONLINEPBX_API_KEY', $2) returning account_id`, [
    webhookKeyHash(key),
    JSON.stringify({ domain: 'smartup.onpbx.ru', allowedIps: [], originate: true }),
  ]);
  return { accountId: r.rows[0].account_id as string, key };
}

const nowS = () => Math.floor(Date.now() / 1000);

async function post(account: Account, body: Record<string, unknown>): Promise<void> {
  const res = await receivePbxWebhook(
    new Request(`http://localhost:3000/api/webhooks/telephony/${account.key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    account.key,
  );
  expect(res.status).toBe(200);
}

const pendingOf = async (account: Account) =>
  (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and processed_on is null order by received_on`, [account.accountId])).rows.map((r) => r.inbound_id as string);

/** Событие АТС вебхуком и разбор задачей channel.inbound. */
async function deliver(account: Account, body: Record<string, unknown>): Promise<void> {
  await post(account, body);
  for (const id of await pendingOf(account)) await processInbound(CHANNEL_SYSTEM, id);
}

const inbound = (event: string, uuid: string, caller: string, extra: Record<string, unknown> = {}) => ({ event, uuid, direction: 'inbound', caller, callee: '712000000', date: nowS(), ...extra });
const outbound = (event: string, uuid: string, extension: string, callee: string, extra: Record<string, unknown> = {}) => ({ event, uuid, direction: 'outbound', caller: extension, callee, date: nowS(), ...extra });

async function call(uuid: string) {
  return (await pools.root.query(`select * from hdh_calls where external_call_id = $1`, [uuid])).rows[0];
}

/** Пропущенный входящий с неизвестного номера: звонил 30 секунд. Возвращает обращение. */
async function missed(account: Account, uuid: string, number: string): Promise<{ ticketId: string; number: number }> {
  pbx.known.add(uuid);
  await deliver(account, inbound('call-start', uuid, number, { date: nowS() - 30 }));
  await deliver(account, inbound('call-end', uuid, number, { call_duration: '30', dialog_duration: '0' }));
  const row = await call(uuid);
  expect(row.status).toBe('missed');
  const t = (await pools.root.query(`select ticket_id, number from hdt_tickets where ticket_id = $1`, [row.ticket_id])).rows[0];
  return { ticketId: t.ticket_id as string, number: t.number as number };
}

test('имя гостя пропущенного звонка не содержит полный номер: номер только во внешнем идентификаторе (0271, отступление 5)', async () => {
  await seedTwoOrgs();
  const account = await pbxAccount();
  const ticket = await missed(account, 'call-k1', '998901110341');
  const [guest] = (
    await pools.root.query(
      `select u.name, i.display_name, i.external_id from hdt_tickets t join auth."user" u on u.id = t.author_id join hdu_contact_identities i on i.user_id = u.id and i.kind = 'call' where t.ticket_id = $1`,
      [ticket.ticketId],
    )
  ).rows;
  expect(guest.external_id).toContain('998901110341');
  expect(guest.name).not.toContain('1110341');
  expect(guest.display_name).not.toContain('1110341');
  expect(guest.name).toBe('+998 90 *** ** 41');
});

test('перезвон с разговором закрывает срок перезвона; перезвон без ответа не закрывает (CH-48, CH-51)', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  await setStaffExtension(staffCtx(f.adminStaff), { userId: f.l1.userId, extension: '111' });
  const ticket = await missed(account, 'call-l1', '998901110342');
  const l1 = staffCtx(f.l1);
  const responded = async () => (await pools.root.query(`select first_responded_on, callback_sla_on, first_response_soon_on from hdt_tickets where ticket_id = $1`, [ticket.ticketId])).rows[0];
  expect((await responded()).callback_sla_on).not.toBeNull();
  // Старый разговор привязали вручную уже после пропущенного. Его нельзя считать перезвоном.
  const before = nowS() - 3600;
  pbx.known.add('call-old');
  await deliver(account, outbound('call-start', 'call-old', '111', '998901110342', { date: before }));
  await deliver(account, outbound('call-answered', 'call-old', '111', '998901110342', { date: before + 5 }));
  await deliver(account, outbound('call-end', 'call-old', '111', '998901110342', {
    date: before + 65, call_duration: '65', dialog_duration: '60',
  }));
  await bindCall(l1, { callId: (await call('call-old')).call_id, ticketNumber: ticket.number });
  expect((await responded()).first_responded_on).toBeNull();
  // Клиент не ответил на перезвон: срок остаётся.
  await callFromTicket(l1, ticket.number);
  await deliver(account, outbound('call-start', 'call-l2', '111', '998901110342'));
  await deliver(account, outbound('call-end', 'call-l2', '111', '998901110342', { call_duration: '20', dialog_duration: '0' }));
  expect((await call('call-l2')).ticket_id).toBe(ticket.ticketId);
  expect((await responded()).first_responded_on).toBeNull();
  // Разговор состоялся: перезвон это первый ответ.
  await callFromTicket(l1, ticket.number);
  await deliver(account, outbound('call-start', 'call-l3', '111', '998901110342'));
  await deliver(account, outbound('call-answered', 'call-l3', '111', '998901110342'));
  await deliver(account, outbound('call-end', 'call-l3', '111', '998901110342', { call_duration: '70', dialog_duration: '61' }));
  expect(await call('call-l3')).toMatchObject({ ticket_id: ticket.ticketId, status: 'ended', duration_s: 61 });
  const after = await responded();
  expect(after.first_responded_on).not.toBeNull();
  expect(after.first_response_soon_on).toBeNull();
});

test('событие исходящего после отказа АТС в звонке из обращения создаёт отдельную строку, а не теряется в закрытой', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110343', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  await setStaffExtension(staffCtx(f.adminStaff), { userId: f.l1.userId, extension: '112' });
  pbx.failOriginate = true;
  await expect(callFromTicket(staffCtx(f.l1), f.tickets.aOrg.number)).rejects.toMatchObject({ code: 'call_failed' });
  // Сотрудник набрал номер сам с того же внутреннего номера.
  pbx.known.add('call-m1');
  await deliver(account, outbound('call-start', 'call-m1', '112', '998901110343'));
  await deliver(account, outbound('call-answered', 'call-m1', '112', '998901110343'));
  await deliver(account, outbound('call-end', 'call-m1', '112', '998901110343', { call_duration: '70', dialog_duration: '61' }));
  expect(await call('call-m1')).toMatchObject({ direction: 'out', status: 'ended', duration_s: 61, staff_user_id: f.l1.userId });
  expect((await pools.root.query(`select status, duration_s from hdh_calls where external_call_id like 'pending:%'`)).rows).toEqual([{ status: 'ended', duration_s: 0 }]);
});

test('внутренний номер отключённого сотрудника: передаётся другому и снимается; звонок на номер идёт новому владельцу', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  const admin = staffCtx(f.adminStaff);
  await setStaffExtension(admin, { userId: f.l1.userId, extension: '120' });
  await setStaffState(admin, { userId: f.l1.userId, state: 'passive' });
  // Звонок на номер отключённого сотрудника к нему не привязывается.
  pbx.known.add('call-n0');
  await deliver(account, inbound('call-start', 'call-n0', '998901110350'));
  await deliver(account, inbound('call-user-start', 'call-n0', '998901110350', { callee: '120' }));
  expect((await call('call-n0')).staff_user_id).toBeNull();
  await setStaffExtension(admin, { userId: f.care.userId, extension: '120' });
  expect((await pools.root.query(`select user_id from hdh_staff_extensions where extension = '120'`)).rows).toEqual([{ user_id: f.care.userId }]);
  expect((await pools.root.query(`select diff from hdc_audit_log where action = 'channel.extension_set' and object_id = $1 order by created_on`, [f.l1.userId])).rows.map((r) => r.diff)).toEqual([
    // Номер принадлежит АТС (решение 0340): в записи журнала и АТС.
    { extension: '120', accountId: account.accountId },
    { extension: null, accountId: account.accountId },
  ]);
  pbx.known.add('call-n1');
  await deliver(account, inbound('call-start', 'call-n1', '998901110351'));
  await deliver(account, inbound('call-user-start', 'call-n1', '998901110351', { callee: '120' }));
  expect((await call('call-n1')).staff_user_id).toBe(f.care.userId);
  // Снять номер у отключённого сотрудника можно.
  await setStaffState(admin, { userId: f.care.userId, state: 'passive' });
  await setStaffExtension(admin, { userId: f.care.userId, extension: '' });
  expect((await pools.root.query(`select count(*)::int as n from hdh_staff_extensions`)).rows[0].n).toBe(0);
  // Назначить номер отключённому по-прежнему нельзя; номер действующего сотрудника не отбирается.
  await expect(setStaffExtension(admin, { userId: f.care.userId, extension: '121' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('обход зависших звонков: разговор без завершения старше 4 часов завершён и разбирается, звонок без ответа старше 10 минут пропущен', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  const add = (uuid: string, status: string, started: string, extra: { staff?: string; number?: string } = {}) =>
    pools.root.query(
      `insert into hdh_calls (account_id, external_call_id, direction, client_number, extension, staff_user_id, status, started_on, answered_on)
       values ($1, $2, 'in', $3, $4, $5, $6, now() - $7::interval, case when $6 = 'answered' then now() - $7::interval end)`,
      [account.accountId, uuid, extra.number ?? null, extra.staff ? '130' : null, extra.staff ?? null, status, started],
    );
  await add('call-o1', 'answered', '5 hours', { staff: f.l1.userId, number: '+998901110361' });
  await add('call-o2', 'ringing', '15 minutes', { number: '+998901110362' });
  await add('call-o3', 'ringing', '2 minutes', { number: '+998901110363' });
  await add('call-o4', 'answered', '1 hour', { number: '+998901110364' });
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  const o1 = await call('call-o1');
  expect(o1.status).toBe('ended');
  expect(o1.ended_on).not.toBeNull();
  // Пропущенный через обход даёт то же, что событие АТС: обращение со сроком перезвона.
  const o2 = await call('call-o2');
  expect(o2.status).toBe('missed');
  expect((await pools.root.query(`select source, callback_sla_on is not null as callback from hdt_tickets where ticket_id = $1`, [o2.ticket_id])).rows).toEqual([{ source: 'phone', callback: true }]);
  expect((await call('call-o3')).status).toBe('ringing');
  expect((await call('call-o4')).status).toBe('answered');
  // Завершённый обходом звонок разбирается.
  await bindCall(staffCtx(f.l1), { callId: o1.call_id, notClient: true });
  expect((await call('call-o1')).outcome).toBe('not_client');
  // Повторный обход ничего не меняет.
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets where source = 'phone'`)).rows[0].n).toBe(1);
});

test('один пропущенный звонок, два события разом: одно обращение и одно событие "пропущенный звонок"', async () => {
  const f = await seedTwoOrgs();
  const account = await pbxAccount();
  // Неизвестный номер: параллельный разбор "пропущен" и "завершён" одного звонка.
  pbx.known.add('call-p1');
  await deliver(account, inbound('call-start', 'call-p1', '998901110371', { date: nowS() - 30 }));
  await post(account, inbound('call-missed', 'call-p1', '998901110371'));
  await post(account, inbound('call-end', 'call-p1', '998901110371', { call_duration: '30', dialog_duration: '0' }));
  const ids = await pendingOf(account);
  expect(ids).toHaveLength(2);
  await Promise.all(ids.map((id) => processInbound(CHANNEL_SYSTEM, id)));
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets where source = 'phone'`)).rows[0].n).toBe(1);
  const p1 = await call('call-p1');
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_events where kind = 'missed_call' and ticket_id = $1`, [p1.ticket_id])).rows[0].n).toBe(1);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_events where kind = 'missed_call'`)).rows[0].n).toBe(1);
  // Опознанный клиент с открытым обращением: одно событие и одно уведомление исполнителю.
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110372', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  await pools.root.query(`update hdt_tickets set modified_on = now() - interval '2 days' where author_id = $1`, [f.aUser.userId]);
  await pools.root.query(`update hdt_tickets set assignee_id = $1, modified_on = now() where ticket_id = $2`, [f.l1.userId, f.tickets.aOrg.ticketId]);
  pbx.known.add('call-p2');
  await deliver(account, inbound('call-start', 'call-p2', '998901110372', { date: nowS() - 30 }));
  await post(account, inbound('call-missed', 'call-p2', '998901110372'));
  await post(account, inbound('call-end', 'call-p2', '998901110372', { call_duration: '30', dialog_duration: '0' }));
  await Promise.all((await pendingOf(account)).map((id) => processInbound(CHANNEL_SYSTEM, id)));
  expect((await call('call-p2')).ticket_id).toBe(f.tickets.aOrg.ticketId);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_events where kind = 'missed_call' and ticket_id = $1`, [f.tickets.aOrg.ticketId])).rows[0].n).toBe(1);
  expect((await pools.root.query(`select count(*)::int as n from hdn_notifications where kind = 'missed_call' and ticket_id = $1`, [f.tickets.aOrg.ticketId])).rows[0].n).toBe(1);
});

test('двойное нажатие "Позвонить": второй запрос не идёт в АТС, пока первый звонок ждёт ответа (HDH1, Б8)', async () => {
  const f = await seedTwoOrgs();
  await pbxAccount();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110351', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  await setStaffExtension(staffCtx(f.adminStaff), { userId: f.l1.userId, extension: '121' });
  const l1 = staffCtx(f.l1);
  const results = await Promise.allSettled([callFromTicket(l1, f.tickets.aOrg.number), callFromTicket(l1, f.tickets.aOrg.number)]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'call_in_progress' } });
  expect(pbx.originated).toHaveLength(1);
  expect((await pools.root.query(`select count(*)::int as n from hdh_calls where external_call_id like 'pending:%'`)).rows[0].n).toBe(1);
});
