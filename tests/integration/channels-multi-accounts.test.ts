import { afterEach, beforeEach, expect, test } from 'vitest';
import { connectTelegram, setPrimaryChannel } from '@/modules/hdh/api/accounts';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { MemoryTelegramBot } from '@/modules/hdn/testing';
import { connectPbx, myCallCard, pbxOverview, receivePbxWebhook, savePbxSettings, setStaffExtension } from '@/modules/hdh/api/calls';
import { processInbound } from '@/modules/hdh/api/jobs';
import { MemoryPbx, setPbxForTests, setTelegramBotFactoryForTests } from '@/modules/hdh/testing';
import { staffCtx } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { memoryBotPerTest } from './helpers/telegram';
import { postTelegram, tgMessage } from './helpers/telegram-channel';
import { seedTwoOrgs } from './isolation/fixture';

// План EXT1-2 (решение владельца 0331 "несколько каждого вида", решение 0340): несколько АТС на портале. Цена ошибки:
// звонок второй АТС не должен попасть к сотруднику первой с тем же внутренним номером, ключ API второй АТС не должен
// попасть в журнал аудита или на экран, основной аккаунт вида один.

const box = channelsPerTest();
const primaryBot = memoryBotPerTest();
let pbx: MemoryPbx;
/** Боты с токеном из формы: по токену своя заглушка со своим секретом вебхука. */
const tokenBots = new Map<string, MemoryTelegramBot>();
beforeEach(() => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
  tokenBots.clear();
  setTelegramBotFactoryForTests(({ token, secret }) => {
    let bot = tokenBots.get(token);
    if (!bot) {
      bot = new MemoryTelegramBot({ secret, username: `bot_${token.split(':')[0]}` });
      tokenBots.set(token, bot);
    }
    return bot;
  });
});
afterEach(() => {
  setPbxForTests(null);
  setTelegramBotFactoryForTests(null);
});

const nowS = () => Math.floor(Date.now() / 1000);
const keyOf = (webhookPath: string) => webhookPath.split('/').at(-1) as string;

async function deliver(accountId: string, key: string, body: Record<string, unknown>): Promise<void> {
  const response = await receivePbxWebhook(
    new Request(`http://localhost:3000/api/webhooks/telephony/${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    key,
  );
  expect(response.status).toBe(200);
  const rows = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and processed_on is null order by received_on`, [accountId])).rows;
  for (const row of rows) await processInbound(CHANNEL_SYSTEM, row.inbound_id as string);
}

const ringing = (uuid: string, caller: string, extension: string) => [
  { event: 'call-start', uuid, direction: 'inbound', caller, callee: '712000000', date: nowS() },
  { event: 'call-user-start', uuid, direction: 'inbound', caller, callee: extension, date: nowS() },
];

test('две АТС с одинаковым внутренним номером 101: звонок каждой АТС попадает к своему сотруднику', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const first = await connectPbx(admin, { name: 'АТС Ташкент', domain: 'tashkent.onpbx.ru', allowedIps: '', originate: false });
  const second = await connectPbx(admin, { name: 'АТС Самарканд', domain: 'samarkand.onpbx.ru', allowedIps: '', originate: false, apiKey: 'key-id:secret-value-2' });
  await setStaffExtension(admin, { userId: f.l1.userId, accountId: first.accountId, extension: '101' });
  await setStaffExtension(admin, { userId: f.care.userId, accountId: second.accountId, extension: '101' });
  // Один сотрудник может иметь номер на каждой АТС; на одной АТС номер у одного сотрудника.
  await setStaffExtension(admin, { userId: f.l1.userId, accountId: second.accountId, extension: '102' });
  await expect(setStaffExtension(admin, { userId: f.l1.userId, accountId: second.accountId, extension: '101' })).rejects.toMatchObject({ code: 'extension_taken' });

  pbx.known.add('multi-1');
  pbx.known.add('multi-2');
  for (const body of ringing('multi-1', '998901110401', '101')) await deliver(first.accountId, keyOf(first.webhookPath), body);
  for (const body of ringing('multi-2', '998901110402', '101')) await deliver(second.accountId, keyOf(second.webhookPath), body);
  const calls = (await pools.root.query(`select external_call_id, account_id, staff_user_id from hdh_calls where external_call_id like 'multi-%' order by external_call_id`)).rows;
  expect(calls).toEqual([
    { external_call_id: 'multi-1', account_id: first.accountId, staff_user_id: f.l1.userId },
    { external_call_id: 'multi-2', account_id: second.accountId, staff_user_id: f.care.userId },
  ]);
  expect((await myCallCard(staffCtx(f.l1)))?.callId).toBeDefined();
  expect((await myCallCard(staffCtx(f.care)))?.callId).toBeDefined();
});

test('ключ API второй АТС хранится зашифрованным, в журнал и на экран не попадает; основная АТС одна и меняется с записью в журнале', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const secret = 'key-id:very-secret-api-key';
  const first = await connectPbx(admin, { name: 'АТС 1', domain: 'one.onpbx.ru', allowedIps: '', originate: true });
  const second = await connectPbx(admin, { name: 'АТС 2', domain: 'two.onpbx.ru', allowedIps: '', originate: false, apiKey: secret });

  const accounts = (await pools.root.query(`select account_id, is_primary, secret_ref from hdh_accounts where kind = 'pbx' order by created_on`)).rows;
  expect(accounts).toEqual([
    { account_id: first.accountId, is_primary: true, secret_ref: 'ONLINEPBX_API_KEY' },
    { account_id: second.accountId, is_primary: false, secret_ref: null },
  ]);
  const stored = (await pools.root.query(`select account_id, name, sealed from hdh_account_secrets`)).rows;
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ account_id: second.accountId, name: 'api_key' });
  expect(stored[0].sealed).toMatch(/^v1\./);
  expect(stored[0].sealed).not.toContain(secret);
  const audit = JSON.stringify((await pools.root.query(`select action, diff from hdc_audit_log where object_id = $1`, [second.accountId])).rows);
  expect(audit).toContain('channel.secrets_saved');
  expect(audit).not.toContain('very-secret');
  const view = await pbxOverview(admin);
  expect(view.accounts.map((a) => [a.accountId, a.isPrimary])).toEqual([
    [first.accountId, true],
    [second.accountId, false],
  ]);
  expect(JSON.stringify(view)).not.toContain('very-secret');

  // Новый ключ сохраняется так же, без значения в журнале.
  await savePbxSettings(admin, { accountId: second.accountId, allowedIps: '203.0.113.5', originate: true, apiKey: 'key-id:rotated-secret' });
  expect(JSON.stringify((await pools.root.query(`select diff from hdc_audit_log where object_id = $1`, [second.accountId])).rows)).not.toContain('rotated-secret');

  expect(await setPrimaryChannel(admin, { accountId: second.accountId })).toBe(true);
  expect(await setPrimaryChannel(admin, { accountId: second.accountId })).toBe(false);
  expect((await pools.root.query(`select account_id from hdh_accounts where kind = 'pbx' and is_primary`)).rows).toEqual([{ account_id: second.accountId }]);
  expect((await pools.root.query(`select diff from hdc_audit_log where action = 'channel.primary_set' and object_id = $1`, [second.accountId])).rows).toEqual([
    { diff: { kind: 'pbx', previous: first.accountId } },
  ]);
  // Второй основной аккаунт вида база не примет.
  await expect(pools.root.query(`update hdh_accounts set is_primary = true where account_id = $1`, [first.accountId])).rejects.toThrow(/hdh_accounts_u2/);
  // Без свежего входа и не администратору менять основной нельзя.
  await expect(setPrimaryChannel(staffCtx(f.l1), { accountId: first.accountId })).rejects.toMatchObject({ code: 'forbidden' });
});

test('АТС неизвестного провайдера: вебхук отвечает 404 и ничего не пишет', async () => {
  const f = await seedTwoOrgs();
  const created = await connectPbx(staffCtx(f.adminStaff), { name: 'АТС', domain: 'x.onpbx.ru', allowedIps: '', originate: false });
  await pools.root.query(`update hdh_accounts set config = jsonb_set(config, '{provider}', '"unknown"') where account_id = $1`, [created.accountId]);
  const key = keyOf(created.webhookPath);
  const response = await receivePbxWebhook(
    new Request(`http://localhost:3000/api/webhooks/telephony/${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ringing('multi-x', '998901110409', '101')[0]) }),
    key,
  );
  expect(response.status).toBe(404);
  expect((await pools.root.query(`select count(*)::int as n from hdh_inbound`)).rows[0].n).toBe(0);
  await expect(connectPbx(staffCtx(f.adminStaff), { name: 'АТС', domain: 'y.onpbx.ru', allowedIps: '', provider: 'unknown' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('два бота Telegram: свой секрет вебхука, приём и ответ через своего бота; токен в журнал не попадает; дубль бота отклоняется', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const token = '7000001:AAEsecondbotTOKENvalue_0123456789abcd';
  const first = await connectTelegram(admin);
  const second = await connectTelegram(admin, { token });
  const bot2 = tokenBots.get(token) as MemoryTelegramBot;
  expect(bot2).toBeDefined();
  const rows = (await pools.root.query(`select account_id, name, secret_ref, is_primary from hdh_accounts where kind = 'telegram_bot' order by created_on`)).rows;
  expect(rows).toEqual([
    { account_id: first.accountId, name: '@hub_test_bot', secret_ref: 'TELEGRAM_BOT_TOKEN', is_primary: true },
    { account_id: second.accountId, name: '@bot_7000001', secret_ref: null, is_primary: false },
  ]);
  expect((await pools.root.query(`select name from hdh_account_secrets where account_id = $1 order by name`, [second.accountId])).rows.map((r) => r.name)).toEqual(['token', 'webhook_secret']);
  expect(JSON.stringify((await pools.root.query(`select diff from hdc_audit_log where object_id = $1`, [second.accountId])).rows)).not.toContain(token);
  const key2 = bot2.webhooks.at(-1)?.url.split('/').at(-1) as string;
  const secret2 = bot2.webhooks.at(-1)?.secret as string;
  // Тот же бот второй раз не подключается, и его вебхук остаётся прежним.
  await expect(connectTelegram(admin, { token })).rejects.toMatchObject({ code: 'telegram_duplicate' });
  expect(bot2.webhooks).toHaveLength(1);
  expect(secret2).not.toBe(MemoryTelegramBot.SECRET);
  // Событие второго бота с секретом основного не принимается.
  expect((await postTelegram(key2, tgMessage({ id: 990_001 }, 'Здравствуйте'))).status).toBe(404);
  expect((await postTelegram(key2, tgMessage({ id: 990_001 }, 'Здравствуйте'), secret2)).status).toBe(200);
  const inbound = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1`, [second.accountId])).rows;
  expect(inbound).toHaveLength(1);
  await processInbound(CHANNEL_SYSTEM, inbound[0].inbound_id as string);
  await dispatchOutbox({ type: 'system', job: 'outbox.dispatch' }, new Date(), box.provider);
  // Ответ ушёл вторым ботом, основной этому человеку ничего не писал.
  expect(bot2.sent.filter((m) => m.chatId === '990001').length).toBeGreaterThan(0);
  expect(primaryBot.bot.sent.filter((m) => m.chatId === '990001')).toEqual([]);
});
