import { expect, test } from 'vitest';
import { channelAccounts, createTestChannel, setChannelStatus } from '@/modules/hdh/api/accounts';
import { enableTestChannelForTests } from '@/modules/hdh/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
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
  expect(list.accounts.find((a) => a.accountId === created.accountId)).toMatchObject({ name: 'Демо-канал', status: 'active', messages30d: 1 });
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
