import { randomBytes } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { channelAccounts, connectSiteChat, connectWhatsApp, createTestChannel, deleteChannel, renameChannel, setChannelStatus } from '@/modules/hdh/api/accounts';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest, deliver, uid } from './helpers/channels';
import { pools } from './helpers/db';

// HDH1, часть В (разбор hdh-improve.md, К1, Б6, Б10; решение 0600): экран "Каналы". Переименование всегда, удаление
// только канала без диалогов, звонков и сессий чата. Сбой записи секретов не оставляет аккаунт без секретов.
// Чат сайта считается чатами за месяц, последний приём по сессиям посетителей.

const fail = vi.hoisted(() => ({ seal: false }));
vi.mock('@/security/secret-box', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/security/secret-box')>();
  return {
    ...real,
    getSecretBox: () => {
      if (fail.seal) {
        fail.seal = false;
        throw new Error('ключ шифрования не задан');
      }
      return real.getSecretBox();
    },
  };
});

channelsPerTest();

const audit = (accountId: string) =>
  pools.root.query(`select action, diff from hdc_audit_log where object_id = $1 order by created_on`, [accountId]).then((r) => r.rows as { action: string; diff: Record<string, unknown> }[]);
const exists = (accountId: string) => pools.root.query(`select 1 from hdh_accounts where account_id = $1`, [accountId]).then((r) => r.rowCount === 1);

test('переименование: название меняется, журнал с прежним и новым названием; первая линия не может (Б10)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const { accountId } = await createTestChannel(admin, { name: 'Канал' });
  expect(await renameChannel(admin, { accountId, name: '  Поддержка Ташкент  ' })).toBe(true);
  expect((await pools.root.query(`select name from hdh_accounts where account_id = $1`, [accountId])).rows[0].name).toBe('Поддержка Ташкент');
  expect((await audit(accountId)).at(-1)).toEqual({ action: 'channel.account_changed', diff: { name: { from: 'Канал', to: 'Поддержка Ташкент' } } });
  expect(await renameChannel(admin, { accountId, name: 'Поддержка Ташкент' })).toBe(false);
  await expect(renameChannel(admin, { accountId, name: ' ' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(renameChannel(staffCtx(await staffWithRole('agent_l1')), { accountId, name: 'Другое' })).rejects.toMatchObject({ code: 'forbidden' });
});

test('удаление канала без диалогов: строки нет, журнал остаётся (Б10)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const { accountId } = await createTestChannel(admin, { name: 'Лишний' });
  expect(await deleteChannel(admin, { accountId })).toBe(true);
  expect(await exists(accountId)).toBe(false);
  expect((await audit(accountId)).at(-1)).toEqual({ action: 'channel.account_deleted', diff: { kind: 'test', name: 'Лишний' } });
  await expect(deleteChannel(admin, { accountId })).rejects.toMatchObject({ code: 'not_found' });
});

test('удаление основного канала: основным становится самый ранний из оставшихся того же вида (проверка HDH1, решение 0600 п. 6)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const primary = (kind: string) => pools.root.query(`select account_id from hdh_accounts where kind = $1 and is_primary`, [kind]).then((r) => r.rows.map((x) => x.account_id as string));
  await pools.root.query(`delete from hdh_accounts where kind = 'webchat_site'`);
  const first = await connectSiteChat(admin, { name: uid('Сайт') });
  const second = await connectSiteChat(admin, { name: uid('Сайт') });
  const third = await connectSiteChat(admin, { name: uid('Сайт') });
  expect(await primary('webchat_site')).toEqual([first.accountId]);
  expect(await deleteChannel(admin, { accountId: first.accountId })).toBe(true);
  expect(await primary('webchat_site')).toEqual([second.accountId]);
  expect((await audit(first.accountId)).at(-1)?.diff).toMatchObject({ kind: 'webchat_site', primaryTo: second.accountId });
  // Удаление не основного основной не трогает.
  expect(await deleteChannel(admin, { accountId: third.accountId })).toBe(true);
  expect(await primary('webchat_site')).toEqual([second.accountId]);
});

test('канал с перепиской не удаляется: отказ channel_in_use, предлагается выключение (Б10)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const created = await createTestChannel(admin, { name: 'Рабочий' });
  const key = created.webhookPath.split('/').at(-1) as string;
  await deliver({ accountId: created.accountId, key }, { chat: uid('chat'), text: 'Здравствуйте' });
  await expect(deleteChannel(admin, { accountId: created.accountId })).rejects.toMatchObject({ code: 'channel_in_use' });
  expect(await exists(created.accountId)).toBe(true);
  expect(await setChannelStatus(admin, { accountId: created.accountId, status: 'disabled' })).toBe(true);
});

test('чат сайта с сессией посетителя тоже не удаляется (Б10)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const { accountId } = await connectSiteChat(admin, { name: uid('Чат') });
  await pools.root.query(
    `insert into hdh_visitor_sessions (token_hash, name, phone, locale, expires_on, account_id) values ($1, 'Гость', '+998900000000', 'ru', now() + interval '1 day', $2)`,
    [randomBytes(32).toString('hex'), accountId],
  );
  await expect(deleteChannel(admin, { accountId })).rejects.toMatchObject({ code: 'channel_in_use' });
});

test('сбой записи секретов WhatsApp: созданный номер удаляется, повтор подключения проходит (К1)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const phoneNumberId = String(Date.now()).slice(-9);
  const input = { name: 'Продажи', phoneNumberId, wabaId: '1234567', displayPhone: '+998 90 111 22 33', accessToken: 'token-1234567890', appSecret: 'secret-1234567890', verifyToken: 'verify-1234567890' };
  fail.seal = true;
  await expect(connectWhatsApp(admin, input)).rejects.toThrow('ключ шифрования не задан');
  expect((await pools.root.query(`select count(*)::int as n from hdh_accounts where config ->> 'phoneNumberId' = $1`, [phoneNumberId])).rows[0].n).toBe(0);
  const { accountId } = await connectWhatsApp(admin, input);
  expect((await pools.root.query(`select count(*)::int as n from hdh_account_secrets where account_id = $1`, [accountId])).rows[0].n).toBe(3);
});

test('чат сайта: за месяц считаются чаты посетителей, последний приём по их сессиям (Б6)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const { accountId } = await connectSiteChat(admin, { name: uid('Сайт') });
  for (let i = 0; i < 2; i++)
    await pools.root.query(
      `insert into hdh_visitor_sessions (token_hash, name, phone, locale, expires_on, account_id) values ($1, 'Гость', '+998900000000', 'ru', now() + interval '1 day', $2)`,
      [randomBytes(32).toString('hex'), accountId],
    );
  const row = (await channelAccounts(admin)).accounts.find((a) => a.accountId === accountId);
  expect(row).toMatchObject({ monthUnit: 'chats', monthCount: 2 });
  expect(row?.lastInboundOn).toBeInstanceOf(Date);
});
