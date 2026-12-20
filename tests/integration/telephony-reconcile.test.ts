import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { runCli } from '@/cli/commands';
import { processInbound, reconcilePbxCalls, requeueStaleInbound } from '@/modules/hdh/api/jobs';
import { receivePbxWebhook } from '@/modules/hdh/api/calls';
import { createOnlinePbx } from '@/modules/hdh/pbx';
import { MemoryPbx, setPbxForTests, webhookKeyHash } from '@/modules/hdh/testing';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { CHANNEL_SYSTEM, channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C7, поток Д, пункт 2 (план C7; решение 0277; ТЗ 19.20 "Обрыв и восстановление потока", CH-10, CH-48): после
// сбоя портал сверяет журнал звонков АТС за окно от последнего принятого события АТС до текущего момента (не больше
// суток) и записывает звонки, которых нет в hdh_calls, в общий приём каналов с тем же ключом, что у вебхука. Дальше
// их разбирает тот же путь, что событие АТС: пропущенный входящий получает обращение со сроком перезвона (C6).

channelsPerTest();
let pbx: MemoryPbx;
beforeEach(() => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
});
afterEach(() => {
  setPbxForTests(null);
  vi.restoreAllMocks();
});

async function pbxAccount(status: 'active' | 'disabled' = 'active'): Promise<{ accountId: string; key: string }> {
  const key = randomBytes(32).toString('base64url');
  const r = await pools.root.query(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config, status) values ('pbx', 'АТС', $1, 'ONLINEPBX_API_KEY', $2, $3) returning account_id`,
    [webhookKeyHash(key), JSON.stringify({ domain: 'smartup.onpbx.ru', allowedIps: [], originate: false }), status],
  );
  return { accountId: r.rows[0].account_id as string, key };
}

const nowS = () => Math.floor(Date.now() / 1000);
const MIN = 60;

async function setLastEvent(accountId: string, minutesAgo: number | null): Promise<void> {
  await pools.root.query(`update hdh_accounts set last_inbound_on = case when $2::int is null then null else now() - make_interval(mins => $2::int) end where account_id = $1`, [accountId, minutesAgo]);
}

/** Разбор всех ещё не разобранных событий задачей channel.inbound, по порядку записи. */
async function processAll(accountId: string): Promise<number> {
  const rows = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and processed_on is null order by received_on`, [accountId])).rows;
  for (const row of rows) await processInbound(CHANNEL_SYSTEM, row.inbound_id as string);
  return rows.length;
}

async function deliver(key: string, body: Record<string, unknown>): Promise<void> {
  const res = await receivePbxWebhook(new Request(`http://localhost:3000/api/webhooks/telephony/${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), key);
  expect(res.status).toBe(200);
}

const callsOf = async (uuids: string[]) => (await pools.root.query(`select * from hdh_calls where external_call_id = any($1) order by started_on`, [uuids])).rows;

test('сверка после сбоя: журнал из трёх звонков, один уже в портале: два новых, пропущенный даёт обращение со сроком перезвона; повтор ничего не добавляет', async () => {
  await seedTwoOrgs();
  const account = await pbxAccount();
  // До сбоя: звонок r1 пришёл вебхуком и разобран. Последнее принятое событие АТС 40 минут назад.
  const r1 = { uuid: 'rec-r1', direction: 'inbound', caller: '998901120301', callee: '101', date: nowS() - 41 * MIN, call_duration: 120, dialog_duration: 100 };
  pbx.history.push(r1);
  await deliver(account.key, { event: 'call-end', ...r1, date: r1.date + r1.call_duration, call_duration: '120', dialog_duration: '100' });
  await processAll(account.accountId);
  expect(await callsOf(['rec-r1'])).toHaveLength(1);
  await setLastEvent(account.accountId, 40);
  // Во время сбоя: пропущенный с неизвестного номера (звонил 30 секунд) и отвеченный. Портал их не видел.
  pbx.history.push(
    { uuid: 'rec-r2', direction: 'inbound', caller: '998901120302', callee: '712000000', date: nowS() - 30 * MIN, call_duration: 30, dialog_duration: 0 },
    { uuid: 'rec-r3', direction: 'inbound', caller: '998901120303', callee: '102', date: nowS() - 20 * MIN, call_duration: 200, dialog_duration: 180 },
  );

  const before = Date.now();
  const result = await reconcilePbxCalls(CHANNEL_SYSTEM, new Date());
  expect(result).toMatchObject({ status: 'done', found: 3, added: 2 });
  // Окно: от последнего принятого события до текущего момента.
  expect(pbx.historyRequests).toHaveLength(1);
  const [request] = pbx.historyRequests;
  expect(request!.domain).toBe('smartup.onpbx.ru');
  expect(Math.abs(request!.from.getTime() - (before - 40 * 60_000))).toBeLessThan(5_000);
  expect(Math.abs(request!.to.getTime() - Date.now())).toBeLessThan(5_000);
  // Записано в общий приём с ключом события АТС, как у вебхука; разбирает фоновый процесс тем же путём.
  expect((await pools.root.query(`select external_event_id from hdh_inbound where account_id = $1 and processed_on is null order by external_event_id`, [account.accountId])).rows.map((r) => r.external_event_id)).toEqual([
    'c:rec-r2:end',
    'c:rec-r3:end',
  ]);
  expect(await processAll(account.accountId)).toBe(2);

  const rows = await callsOf(['rec-r1', 'rec-r2', 'rec-r3']);
  expect(rows.map((r) => [r.external_call_id, r.status])).toEqual([
    ['rec-r1', 'ended'],
    ['rec-r2', 'missed'],
    ['rec-r3', 'ended'],
  ]);
  const missed = rows[1];
  expect(missed.client_number).toBe('+998901120302');
  // Начало звонка по журналу АТС, а не время сверки.
  expect(Math.abs(missed.started_on.getTime() / 1000 - (nowS() - 30 * MIN))).toBeLessThan(5);
  expect(rows[2]).toMatchObject({ duration_s: 180, ticket_id: null });
  const ticket = (await pools.root.query(`select org_id, source, title, callback_sla_on from hdt_tickets where ticket_id = $1`, [missed.ticket_id])).rows[0];
  expect(ticket).toMatchObject({ org_id: SERVICE_ORG_ID, source: 'phone', title: 'Пропущенный звонок' });
  expect(ticket.callback_sla_on).not.toBeNull();

  // Повтор сверки (команда с окном в час захватывает все три звонка): ни событий, ни звонков, ни обращений.
  const tickets = (await pools.root.query(`select count(*)::int as n from hdt_tickets`)).rows[0].n;
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date(), { hours: 1 })).toMatchObject({ status: 'done', found: 3, added: 0 });
  expect(await processAll(account.accountId)).toBe(0);
  expect(await callsOf(['rec-r1', 'rec-r2', 'rec-r3'])).toHaveLength(3);
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets`)).rows[0].n).toBe(tickets);
  expect((await pools.root.query(`select count(*)::int as n from hdh_inbound where account_id = $1`, [account.accountId])).rows[0].n).toBe(3);
});

test('П17, П18. История дополняет потерянное завершение, поздний вебхук не создаёт второй срок', async () => {
  await seedTwoOrgs();
  const { accountId, key } = await pbxAccount();
  const record = { uuid: 'lost-end', direction: 'inbound', caller: '998901120399', callee: '101', date: nowS() - 1800 };
  pbx.known.add(record.uuid);
  await deliver(key, { ...record, event: 'call-start' });
  await processAll(accountId);
  expect(await callsOf([record.uuid])).toMatchObject([{ status: 'ringing', ended_on: null }]);
  await setLastEvent(accountId, 20);
  pbx.history.push({ ...record, call_duration: 30, dialog_duration: 0 });
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date())).toMatchObject({ added: 1 });
  expect(await processAll(accountId)).toBe(1);
  const [missed] = await callsOf([record.uuid]);
  expect(missed).toMatchObject({ status: 'missed', ticket_id: expect.any(String) });
  await deliver(key, { ...record, event: 'call-end', date: record.date + 30, call_duration: '30', dialog_duration: '0' });
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date(), { hours: 1 })).toMatchObject({ added: 0 });
  expect(await processAll(accountId)).toBe(0);
  expect(await callsOf([record.uuid])).toMatchObject([{ ticket_id: missed.ticket_id }]);
});

test('окно сверки не больше суток: давнее последнее событие, его нет совсем, команда с большим окном', async () => {
  const account = await pbxAccount();
  const day = 86_400_000;
  await setLastEvent(account.accountId, 3 * 24 * 60);
  await reconcilePbxCalls(CHANNEL_SYSTEM, new Date());
  await setLastEvent(account.accountId, null);
  await reconcilePbxCalls(CHANNEL_SYSTEM, new Date());
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date(), { hours: 48 })).toMatchObject({ status: 'invalid' });
  expect(pbx.historyRequests).toHaveLength(2);
  for (const r of pbx.historyRequests) expect(Math.abs(r.to.getTime() - r.from.getTime() - day)).toBeLessThan(5_000);
  // Звонок старше суток, даже если АТС его отдала, не записывается.
  pbx.history.push({ uuid: 'rec-old', direction: 'inbound', caller: '998901120311', callee: '712000000', date: nowS() - 30 * 3600, call_duration: 30, dialog_duration: 0 });
  pbx.ignoreWindow = true;
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'done', found: 1, added: 0 });
  expect((await pools.root.query(`select count(*)::int as n from hdh_inbound`)).rows[0].n).toBe(0);
});

test('обход фонового процесса: сверка после 15 минут без событий АТС, не чаще раза в 15 минут', async () => {
  const account = await pbxAccount();
  await setLastEvent(account.accountId, 5);
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  expect(pbx.historyRequests).toHaveLength(0);
  await setLastEvent(account.accountId, 20);
  pbx.history.push({ uuid: 'rec-w1', direction: 'inbound', caller: '998901120321', callee: '712000000', date: nowS() - 10 * MIN, call_duration: 40, dialog_duration: 0 });
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  expect(pbx.historyRequests).toHaveLength(1);
  expect(await processAll(account.accountId)).toBe(1);
  expect((await callsOf(['rec-w1']))[0]).toMatchObject({ status: 'missed' });
  // Следующие обходы в том же окне АТС не спрашивают.
  await setLastEvent(account.accountId, 20);
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  expect(pbx.historyRequests).toHaveLength(1);
  // Через 15 минут снова.
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date(Date.now() + 16 * 60_000));
  expect(pbx.historyRequests).toHaveLength(2);
});

test('выключенный аккаунт АТС: сверки нет ни в обходе, ни командой; сбой АТС не роняет обход', async () => {
  const account = await pbxAccount('disabled');
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'skipped' });
  expect(pbx.historyRequests).toHaveLength(0);
  // Включённый аккаунт, АТС отвечает ошибкой: итог failed, обход идёт дальше.
  await pools.root.query(`update hdh_accounts set status = 'active' where account_id = $1`, [account.accountId]);
  pbx.historyFails = true;
  await expect(requeueStaleInbound(CHANNEL_SYSTEM, new Date())).resolves.toBeTypeOf('number');
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'failed' });
});

test('команда hub telephony:reconcile: итог сверки, без АТС и без журнала код 1', async () => {
  const run = async (args: string[]) => {
    const out: string[] = [];
    const io = { env: {}, out: (l: string) => void out.push(l), err: (l: string) => void out.push(l), readSecret: async () => '' };
    return { code: await runCli(['telephony:reconcile', ...args], io), text: out.join('\n') };
  };
  expect(await run([])).toMatchObject({ code: 1, text: expect.stringContaining('не подключена') });
  const account = await pbxAccount();
  pbx.history.push({ uuid: 'rec-c1', direction: 'inbound', caller: '998901120331', callee: '712000000', date: nowS() - 30 * MIN, call_duration: 3, dialog_duration: 0 });
  expect(await run(['--hours', '2'])).toMatchObject({ code: 0, text: expect.stringContaining('звонков 1, новых в портале 1') });
  expect(await run(['--hours', '2'])).toMatchObject({ code: 0, text: expect.stringContaining('звонков 1, новых в портале 0') });
  expect((await pools.root.query(`select external_event_id from hdh_inbound where account_id = $1`, [account.accountId])).rows).toEqual([{ external_event_id: 'c:rec-c1:end' }]);
  setPbxForTests(createOnlinePbx({ apiUrl: 'https://api2.onlinepbx.ru' }));
  expect(await run([])).toMatchObject({ code: 1, text: expect.stringContaining('вопрос 31') });
});

test('настоящая реализация без ключа: "не поддерживается" без сетевых запросов; сверка тихо ничего не делает, обход не падает', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const window = { from: new Date(Date.now() - 3_600_000), to: new Date() };
  expect(await createOnlinePbx({ apiUrl: 'https://api2.onlinepbx.ru' }).callHistory('smartup.onpbx.ru', window)).toEqual({ ok: false, reason: 'unsupported' });
  // С ключом тоже: метод истории звонков OnlinePBX не сверен (вопрос 31).
  expect(await createOnlinePbx({ apiKey: 'id:key', apiUrl: 'https://api2.onlinepbx.ru' }).callHistory('smartup.onpbx.ru', window)).toEqual({ ok: false, reason: 'unsupported' });
  setPbxForTests(createOnlinePbx({ apiUrl: 'https://api2.onlinepbx.ru' }));
  const account = await pbxAccount();
  await setLastEvent(account.accountId, 60);
  await expect(requeueStaleInbound(CHANNEL_SYSTEM, new Date())).resolves.toBeTypeOf('number');
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'unsupported', found: 0, added: 0 });
  setPbxForTests(createOnlinePbx({ apiKey: 'id:key', apiUrl: 'https://api2.onlinepbx.ru' }));
  expect(await reconcilePbxCalls(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'unsupported' });
  expect((await pools.root.query(`select count(*)::int as n from hdh_inbound`)).rows[0].n).toBe(0);
  expect(fetchSpy).not.toHaveBeenCalled();
});
