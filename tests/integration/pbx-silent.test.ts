import { beforeEach, expect, test } from 'vitest';
import { setChannelStatus } from '@/modules/hdh/api/accounts';
import { checkPbxSilence, requeueStaleInbound } from '@/modules/hdh/api/jobs';
import { opsAlertText } from '@/modules/hdn/api/ops';
import { staffCtx, staffWithRole } from './helpers/auth';
import { CHANNEL_SYSTEM } from './helpers/channels';
import { pools } from './helpers/db';
import { inboundPerTest } from './helpers/inbound';
import { deliverPbx, nowS, pbxAccount } from './helpers/recordings';

// Веха CA, поток Б, задача Б7 (решение 0310, ответ 5; решение 0312): если OnlinePBX перестал слать события, дежурные
// получают сигнал pbx_silent после 30 минут без событий АТС в рабочее время календаря поддержки, один раз за сбой.
// Ночью и при выключенной телефонии сигнала нет; первое событие после тишины снимает состояние.

const mail = inboundPerTest();
const WEEK = { 0: null, 1: ['08:00', '20:00'], 2: ['08:00', '20:00'], 3: ['08:00', '20:00'], 4: ['08:00', '20:00'], 5: ['08:00', '20:00'], 6: ['09:00', '17:00'] };
/** Местное время Ташкента (UTC+5) как момент. */
const tashkent = (local: string) => new Date(`${local}:00+05:00`);
const alerts = () => mail.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-pbx_silent'));
const lastEventAt = (accountId: string, at: Date) => pools.root.query(`update hdh_accounts set last_inbound_on = $2 where account_id = $1`, [accountId, at]);

beforeEach(async () => {
  await pools.root.query(`insert into hdc_settings (code, value) values ('notify.oncall_emails', '["duty@smartup24.com"]') on conflict (code) do update set value = excluded.value`);
  await pools.root.query(`delete from hdr_business_calendars where code = 'default'`);
  await pools.root.query(`insert into hdr_business_calendars (code, timezone, week_hours, holidays) values ('default', 'Asia/Tashkent', $1, '{}')`, [JSON.stringify(WEEK)]);
  await pools.root.query(`delete from hdh_accounts where kind = 'pbx'`);
});

test('pbx_silent: 30 минут без событий АТС в рабочее время дают один сигнал; повтор обхода в ту же тишину молчит', async () => {
  const account = await pbxAccount();
  // Среда, 11:00. Последнее событие в 10:35: 25 минут тишины, сигнала нет.
  await lastEventAt(account.accountId, tashkent('2026-12-09T10:35'));
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T11:00'))).toBe('ok');
  expect(alerts()).toEqual([]);
  // 11:06: 31 минута тишины, сигнал один раз.
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T11:06'))).toBe('alerted');
  expect(alerts()).toHaveLength(1);
  expect(alerts()[0]!.message.text).toContain(opsAlertText({ code: 'pbx_silent', count: 1, minutes: 31 }));
  // Тишина продолжается: сигнал не повторяется ни через минуту, ни через два часа.
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T11:07'))).toBe('quiet');
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T13:30'))).toBe('quiet');
  expect(alerts()).toHaveLength(1);
});

test('pbx_silent: ночью и до 30 рабочих минут утром сигнала нет; считается только рабочее время', async () => {
  const account = await pbxAccount();
  // Последнее событие в среду в 19:50. Ночью рабочих минут не прибавляется.
  await lastEventAt(account.accountId, tashkent('2026-12-09T19:50'));
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T23:30'))).toBe('ok');
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-10T03:00'))).toBe('ok');
  // Четверг 08:15: 10 минут вечера и 15 утра, всего 25, сигнала нет; в 08:21 рабочих минут 31.
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-10T08:15'))).toBe('ok');
  expect(alerts()).toEqual([]);
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-10T08:21'))).toBe('alerted');
  expect(alerts()).toHaveLength(1);
  // Воскресенье выходной: сигнала нет, даже если АТС молчит с субботы.
  await lastEventAt(account.accountId, tashkent('2026-12-12T16:50'));
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-13T12:00'))).toBe('ok');
});

test('pbx_silent: выключенная телефония и АТС без подключения сигнала не дают', async () => {
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T12:00'))).toBe('skipped');
  const account = await pbxAccount();
  await lastEventAt(account.accountId, tashkent('2026-12-09T09:00'));
  await pools.root.query(`update hdh_accounts set status = 'disabled' where account_id = $1`, [account.accountId]);
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T12:00'))).toBe('skipped');
  expect(alerts()).toEqual([]);
});

test('pbx_silent: первое событие после тишины снимает состояние, следующая тишина даёт новый сигнал', async () => {
  const account = await pbxAccount();
  await lastEventAt(account.accountId, tashkent('2026-12-09T09:00'));
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T10:00'))).toBe('alerted');
  // Событие АТС пришло вебхуком: время последнего приёма обновилось, тишины нет.
  await pools.root.query(`update hdh_accounts set last_inbound_on = null where account_id = $1`, [account.accountId]);
  await deliverPbx(account, { event: 'call-start', uuid: 'pbx-silent-1', direction: 'inbound', caller: '998901110401', callee: '101', date: nowS() });
  const last = (await pools.root.query(`select last_inbound_on from hdh_accounts where account_id = $1`, [account.accountId])).rows[0].last_inbound_on as Date;
  expect(last).not.toBeNull();
  expect(await checkPbxSilence(CHANNEL_SYSTEM, new Date(last.getTime() + 5 * 60_000))).not.toBe('alerted');
  // Новая тишина после этого события (в рабочее время): новый сигнал.
  await lastEventAt(account.accountId, tashkent('2026-12-09T14:00'));
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T14:40'))).toBe('alerted');
  expect(alerts()).toHaveLength(2);
});

test('pbx_silent: ежеминутный обход каналов проверяет тишину АТС', async () => {
  const account = await pbxAccount();
  // Обход в рабочее время (среда, 12:00 по Ташкенту), последнее событие в 09:00: три рабочих часа тишины. Сигнал
  // приходит ровно один раз и только от обхода (без вызова проверки тишины в обходе сигнала нет).
  await lastEventAt(account.accountId, tashkent('2026-12-09T09:00'));
  await requeueStaleInbound(CHANNEL_SYSTEM, tashkent('2026-12-09T12:00'));
  expect(alerts()).toHaveLength(1);
  // Следующий обход в ту же тишину сигнал не повторяет.
  await requeueStaleInbound(CHANNEL_SYSTEM, tashkent('2026-12-09T12:01'));
  expect(alerts()).toHaveLength(1);
});

test('pbx_silent: после повторного включения АТС тишина считается от включения, а не от последнего события', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const account = await pbxAccount();
  await lastEventAt(account.accountId, tashkent('2026-12-09T09:00'));
  // Включение кнопкой "Включить" записывает время включения в настройки аккаунта.
  expect(await setChannelStatus(admin, { accountId: account.accountId, status: 'disabled' })).toBe(true);
  const before = Date.now();
  expect(await setChannelStatus(admin, { accountId: account.accountId, status: 'active' })).toBe(true);
  const config = (await pools.root.query(`select config from hdh_accounts where account_id = $1`, [account.accountId])).rows[0].config as Record<string, unknown>;
  expect(Date.parse(String(config.enabledOn))).toBeGreaterThanOrEqual(before - 1000);
  // АТС выключали с утра и включили в 11:50: в 12:00 тишина 10 минут, сигнала нет; в 12:21 уже 31 минута.
  await pools.root.query(`update hdh_accounts set config = config || jsonb_build_object('enabledOn', $2::text) where account_id = $1`, [account.accountId, tashkent('2026-12-09T11:50').toISOString()]);
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T12:00'))).toBe('ok');
  expect(alerts()).toEqual([]);
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T12:21'))).toBe('alerted');
  expect(alerts()).toHaveLength(1);
  // Событие после включения снова становится точкой отсчёта.
  await lastEventAt(account.accountId, tashkent('2026-12-09T13:00'));
  expect(await checkPbxSilence(CHANNEL_SYSTEM, tashkent('2026-12-09T13:20'))).toBe('ok');
});
