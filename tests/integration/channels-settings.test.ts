import { expect, test } from 'vitest';
import { channelAccounts, createTestChannel, setChannelStatus } from '@/modules/hdh/api/accounts';
import { enableTestChannelForTests } from '@/modules/hdh/testing';
import { ensureOrg, staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest, deliver } from './helpers/channels';
import { pools } from './helpers/db';

// Веха C0: экран "Настройки > Каналы" (ТЗ 19.14, CH-20; решение 0261, ответ 3). Только администратор со свежим
// входом, изменение в журнале аудита, заглушка канала только при включённом HUB_TEST_CHANNEL.

channelsPerTest();

const audit = (accountId: string) =>
  pools.root.query(`select action, diff from hdc_audit_log where object_id = $1 order by created_on`, [accountId]).then((r) => r.rows);

test('администратор подключает заглушку: адрес вебхука с ключом один раз, в базе только хеш, запись в журнале', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const created = await createTestChannel(admin, { name: 'Демо-канал' });
  expect(created.webhookPath).toMatch(/^\/api\/webhooks\/channels\/[A-Za-z0-9_-]{43}$/);
  const key = created.webhookPath.split('/').at(-1) as string;
  const row = (await pools.root.query(`select kind, webhook_key_hash, status from hdh_accounts where account_id = $1`, [created.accountId])).rows[0];
  expect(row).toMatchObject({ kind: 'test', status: 'active' });
  expect(row.webhook_key_hash).not.toContain(key);
  expect(await audit(created.accountId)).toEqual([{ action: 'channel.account_created', diff: { kind: 'test', name: 'Демо-канал' } }]);
  // Адрес действительно принимает события.
  expect((await deliver({ accountId: created.accountId, key }, { chat: 'demo-chat', text: 'Проверка' })).result).toBe('message');
  const list = await channelAccounts(admin);
  expect(list.testChannel).toBe(true);
  expect(list.accounts.find((a) => a.accountId === created.accountId)).toMatchObject({ name: 'Демо-канал', status: 'active', monthUnit: 'messages', monthCount: 1 });
});

test('выключение и включение канала пишут журнал аудита в той же транзакции (CH-20)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const { accountId } = await createTestChannel(admin, { name: 'Канал' });
  expect(await setChannelStatus(admin, { accountId, status: 'disabled' })).toBe(true);
  expect(await setChannelStatus(admin, { accountId, status: 'disabled' })).toBe(false);
  expect(await setChannelStatus(admin, { accountId, status: 'active' })).toBe(true);
  expect((await audit(accountId)).map((r) => r.action)).toEqual(['channel.account_created', 'channel.account_changed', 'channel.account_changed']);
  expect((await audit(accountId))[1].diff).toEqual({ status: { from: 'active', to: 'disabled' } });
});

test('не администратор и вход старше 15 минут не меняют каналы; заглушку нельзя подключить, если она выключена', async () => {
  const care = staffCtx(await staffWithRole('care'));
  await expect(createTestChannel(care, { name: 'Канал' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(channelAccounts(care)).rejects.toMatchObject({ code: 'forbidden' });
  const admin = staffCtx(await staffWithRole('admin'));
  await expect(createTestChannel({ ...admin, freshAuthAt: new Date(Date.now() - 16 * 60_000) }, { name: 'Канал' })).rejects.toMatchObject({ code: 'stale_session' });
  enableTestChannelForTests(false);
  await expect(createTestChannel(admin, { name: 'Канал' })).rejects.toMatchObject({ code: 'test_channel_off' });
  expect((await channelAccounts(admin)).testChannel).toBe(false);
});

test('сотрудник читает аккаунт без секретов, клиент не читает ничего; менять может только администратор (политики базы)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const { accountId } = await createTestChannel(admin, { name: 'Канал' });
  const l1 = await staffWithRole('agent_l1');
  const { asActor } = await import('./helpers/db');
  const seen = await asActor(pools.app, l1.actor, (c) => c.query(`select name, status from hdh_accounts where account_id = $1`, [accountId]));
  expect(seen.rows).toEqual([{ name: 'Канал', status: 'active' }]);
  const changed = await asActor(pools.app, l1.actor, (c) => c.query(`update hdh_accounts set status = 'disabled' where account_id = $1`, [accountId]));
  expect(changed.rowCount).toBe(0);
});

// План MR4, пункт А (решение 0500): общая таблица каналов по ТЗ 19.14. "За месяц" считается за календарный месяц:
// сообщения у ботов, номеров и чатов, звонки у АТС. "Расходы" только у WhatsApp, "Проверка" по виду канала, у АТС без
// звонка из портала состояние "только учёт", сводка групп Telegram отдельной строкой.
test('таблица каналов по ТЗ 19.14: месяц, расходы, проверка, только учёт и сводка групп', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const insert = async (kind: string, name: string, config: Record<string, unknown> = {}) =>
    (
      await pools.root.query(`insert into hdh_accounts (kind, name, config, webhook_key_hash) values ($1, $2, $3, encode(sha256(random()::text::bytea), 'hex')) returning account_id`, [kind, name, JSON.stringify(config)])
    ).rows[0].account_id as string;
  const wa = await insert('whatsapp_number', 'Номер MR4');
  const pbx = await insert('pbx', 'АТС MR4', { domain: 'mr4.onpbx.ru' });
  const bot = await insert('telegram_bot', 'Бот MR4', { privacyOff: true, privacyCheckedOn: '2026-12-01T09:05:00.000Z' });
  const month = `${new Date().toISOString().slice(0, 7)}-01`;
  await pools.root.query(`insert into hdh_channel_usage (account_id, month, category, count, est_cost) values ($1, $2, 'service', 3, 0.0300), ($1, $2, 'transcription', 90, 0), ($1, '2020-01-01', 'service', 9, 9)`, [wa, month]);
  await pools.root.query(`insert into hdh_wa_templates (account_id, name, locale, category, status) values ($1, 'a', 'ru', 'UTILITY', 'APPROVED'), ($1, 'b', 'ru', 'UTILITY', 'APPROVED'), ($1, 'c', 'ru', 'UTILITY', 'PENDING')`, [wa]);
  await pools.root.query(`insert into hdh_calls (account_id, external_call_id, direction, started_on) values ($1, 'mr4-1', 'in', now()), ($1, 'mr4-2', 'out', now()), ($1, 'mr4-old', 'in', '2020-01-01')`, [pbx]);
  const list = await channelAccounts(admin);
  const row = (id: string) => list.accounts.find((a) => a.accountId === id);
  expect(row(wa)).toMatchObject({ monthUnit: 'messages', monthCount: 0, costUsd: '0.0300', check: { kind: 'templates', approved: 2 }, accountingOnly: false });
  expect(row(pbx)).toMatchObject({ monthUnit: 'calls', monthCount: 2, costUsd: null, check: { kind: 'recording', on: false }, accountingOnly: true });
  expect(row(bot)).toMatchObject({ monthUnit: 'messages', costUsd: null, check: { kind: 'telegram', privacyOff: true, checkedOn: new Date('2026-12-01T09:05:00.000Z') }, accountingOnly: false });
  // Выключенная АТС не "только учёт": состояние "выключен".
  await pools.root.query(`update hdh_accounts set status = 'disabled' where account_id = $1`, [pbx]);
  expect((await channelAccounts(admin)).accounts.find((a) => a.accountId === pbx)?.accountingOnly).toBe(false);
  // Сводка групп: привязанные из действующих групп; закрытая группа не считается.
  const org = await ensureOrg('Клиент MR4');
  await pools.root.query(
    `insert into hdh_threads (account_id, kind, external_id, org_id, status) values ($1, 'group', 'mr4-g1', $2, 'active'), ($1, 'group', 'mr4-g2', null, 'active'), ($1, 'group', 'mr4-g3', null, 'closed')`,
    [bot, org],
  );
  const after = (await channelAccounts(admin)).groups;
  expect(after.linked - list.groups.linked).toBe(1);
  expect(after.total - list.groups.total).toBe(2);
  expect(after.tickets).toBeGreaterThanOrEqual(0);
});
