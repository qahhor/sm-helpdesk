import { afterEach, beforeEach, expect, test } from 'vitest';
import { cleanupCallMedia } from '@/modules/hdh/api/recording-jobs';
import { forgetOwnVoiceTranscripts, forgetPersonCallTraces } from '@/modules/hdh/api/recordings';
import { runIdentityEvent } from '@/modules/hdh/core/telegram-identity';
import { MemoryPbx, setPbxForTests } from '@/modules/hdh/testing';
import { clientCtx, staffCtx } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { endedCallWithRecording, pbxAccount, setSetting } from './helpers/recordings';
import { linkTelegramFixture, memoryBotPerTest, tgUpdate } from './helpers/telegram';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C7, поток А, задача 7 (ТЗ 14.6, 19.11; план C7, решение 8; ответ владельца 0272, п. 5; решение 0273): ссылки
// на записи и расшифровки хранятся 365 суток (telephony.keep_days), ночная очистка удаляет просроченные; обезличивание
// человека удаляет ссылки и расшифровки его звонков и его голосовых сообщений сразу; отвязка канала - расшифровки
// голосовых сообщений из этого канала.

channelsPerTest();
memoryBotPerTest();
let pbx: MemoryPbx;
let f: Fixture;
let account: { accountId: string; key: string };
const SYSTEM = { type: 'system', job: 'maintenance.cleanup' } as const;

beforeEach(async () => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
  f = await seedTwoOrgs();
  await setSetting('telephony.recording', true);
  account = await pbxAccount();
});
afterEach(() => setPbxForTests(null));

let serial = 0;
async function callOf(userId: string | null) {
  serial += 1;
  const uuid = `ret-${serial}`;
  pbx.known.add(uuid);
  const call = await endedCallWithRecording(account, uuid, `https://smartup.onpbx.ru/r/${serial}.mp3`, `99890111${String(600 + serial).padStart(4, '0')}`);
  if (userId) await pools.root.query(`update hdh_calls set user_id = $1, org_id = $2 where call_id = $3`, [userId, f.orgA.orgId, call.call_id]);
  await pools.root.query(`insert into hdh_call_transcripts (call_id, provider, state, body, delete_after) values ($1, 'memory', 'done', 'Текст', now() + interval '365 days')`, [call.call_id]);
  return call.call_id as string;
}

async function voiceOf(userId: string, source: string): Promise<string> {
  const ticketId = f.tickets.aOrg.ticketId;
  const [message] = (
    await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source) values ($1, $2, $3, 'client', 'Голосовое', $4) returning message_id`, [f.orgA.orgId, ticketId, userId, source])
  ).rows;
  const [att] = (
    await pools.root.query(
      `insert into hdt_attachments (org_id, ticket_id, message_id, uploader_id, storage_key, file_name, mime, size, scan_status) values ($1, $2, $3, $4, $5, 'voice.ogg', 'audio/ogg', 10, 'clean') returning attachment_id`,
      [f.orgA.orgId, ticketId, message.message_id, userId, `files/${f.orgA.orgId}/v${++serial}`],
    )
  ).rows;
  await pools.root.query(`insert into hdh_call_transcripts (attachment_id, provider, state, body, delete_after) values ($1, 'memory', 'done', 'Текст', now() + interval '365 days')`, [att.attachment_id]);
  return att.attachment_id as string;
}

/**
 * Голосовое, которым открыто обращение из канала: вложение у обращения без сообщения (message_id пусто), канал
 * берётся из источника обращения (проверка C7, С2).
 */
async function firstVoiceOf(userId: string, source: string): Promise<string> {
  const [ticket] = (
    await pools.root.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source) values ($1, $2, 'question', 'minor', 'p3', 'private', 'Голосовое', 'Голосовое', 'ru', $3) returning ticket_id`,
      [f.orgA.orgId, userId, source],
    )
  ).rows;
  const [att] = (
    await pools.root.query(
      `insert into hdt_attachments (org_id, ticket_id, message_id, uploader_id, storage_key, file_name, mime, size, scan_status) values ($1, $2, null, $3, $4, 'voice.ogg', 'audio/ogg', 10, 'clean') returning attachment_id`,
      [f.orgA.orgId, ticket.ticket_id, userId, `files/${f.orgA.orgId}/v${++serial}`],
    )
  ).rows;
  await pools.root.query(`insert into hdh_call_transcripts (attachment_id, provider, state, body, delete_after) values ($1, 'memory', 'done', 'Текст', now() + interval '365 days')`, [att.attachment_id]);
  return att.attachment_id as string;
}

const count = async (table: string) => (await pools.root.query(`select count(*)::int as n from ${table}`)).rows[0].n as number;

test('ночная очистка: строки старше срока удаляются, свежие остаются; укороченный срок применяется к прежним строкам', async () => {
  const old = await callOf(null);
  const fresh = await callOf(null);
  await pools.root.query(`update hdh_call_recordings set received_on = now() - interval '400 days', created_on = now() - interval '400 days', delete_after = now() - interval '35 days' where call_id = $1`, [old]);
  await pools.root.query(`update hdh_call_transcripts set created_on = now() - interval '400 days', delete_after = now() - interval '35 days' where call_id = $1`, [old]);
  expect(await cleanupCallMedia(SYSTEM, new Date())).toBe(2);
  expect((await pools.root.query(`select call_id from hdh_call_recordings`)).rows.map((r) => r.call_id)).toEqual([fresh]);
  expect((await pools.root.query(`select call_id from hdh_call_transcripts`)).rows.map((r) => r.call_id)).toEqual([fresh]);
  // Срок сократили до 30 суток: строка 40-дневной давности удаляется, хотя её delete_after ещё впереди.
  await pools.root.query(`update hdh_call_recordings set received_on = now() - interval '40 days', created_on = now() - interval '40 days' where call_id = $1`, [fresh]);
  await setSetting('telephony.keep_days', 30);
  expect(await cleanupCallMedia(SYSTEM, new Date())).toBe(1);
  expect(await count('hdh_call_recordings')).toBe(0);
  // Звонки остаются: удаляется только ссылка и расшифровка.
  expect(await count('hdh_calls')).toBe(2);
});

test('обезличивание человека: ссылки и расшифровки его звонков и голосовых сообщений удаляются сразу, чужие остаются', async () => {
  const mine = await callOf(f.aUser.userId);
  const other = await callOf(f.bUser.userId);
  const voice = await voiceOf(f.aUser.userId, 'telegram');
  const otherVoice = await voiceOf(f.aAdmin.userId, 'telegram');
  await expect(forgetPersonCallTraces(staffCtx(f.l1), { userId: f.aUser.userId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(forgetPersonCallTraces({ ...staffCtx(f.adminStaff), freshAuthAt: new Date(0) }, { userId: f.aUser.userId })).rejects.toMatchObject({ code: 'stale_session' });
  expect(await forgetPersonCallTraces(staffCtx(f.adminStaff), { userId: f.aUser.userId })).toEqual({ recordings: 1, transcripts: 2 });
  expect((await pools.root.query(`select call_id from hdh_call_recordings`)).rows.map((r) => r.call_id)).toEqual([other]);
  const left = (await pools.root.query(`select call_id, attachment_id from hdh_call_transcripts order by created_on`)).rows;
  expect(left).toEqual([
    { call_id: other, attachment_id: null },
    { call_id: null, attachment_id: otherVoice },
  ]);
  expect(left.some((r) => r.call_id === mine || r.attachment_id === voice)).toBe(false);
});

test('отвязка канала клиентом: расшифровки его голосовых сообщений из этого канала удаляются', async () => {
  const telegram = await voiceOf(f.aUser.userId, 'telegram');
  const whatsapp = await voiceOf(f.aUser.userId, 'whatsapp');
  const someoneElse = await voiceOf(f.aAdmin.userId, 'telegram');
  expect(await forgetOwnVoiceTranscripts(await clientCtx(f.aUser), 'telegram')).toBe(1);
  const left = (await pools.root.query(`select attachment_id from hdh_call_transcripts order by created_on`)).rows.map((r) => r.attachment_id);
  expect(left).toEqual([whatsapp, someoneElse]);
  expect(left).not.toContain(telegram);
  expect(await forgetOwnVoiceTranscripts(await clientCtx(f.aUser), 'whatsapp')).toBe(1);
  expect(await count('hdh_call_transcripts')).toBe(1);
});

test('отвязка канала: расшифровка голосового, которым открыто обращение из этого канала, тоже удаляется (проверка C7, С2)', async () => {
  const first = await firstVoiceOf(f.aUser.userId, 'telegram');
  const firstWhatsapp = await firstVoiceOf(f.aUser.userId, 'whatsapp');
  expect(await forgetOwnVoiceTranscripts(await clientCtx(f.aUser), 'telegram')).toBe(1);
  expect((await pools.root.query(`select attachment_id from hdh_call_transcripts`)).rows.map((r) => r.attachment_id)).toEqual([firstWhatsapp]);
  expect(first).not.toBe(firstWhatsapp);
  expect(await forgetOwnVoiceTranscripts(await clientCtx(f.aUser), 'whatsapp')).toBe(1);
  expect(await count('hdh_call_transcripts')).toBe(0);
});

test('отвязка командой бота: расшифровки его голосовых сообщений из Telegram удаляются, чужие остаются', async () => {
  await linkTelegramFixture(f.aUser, 777101);
  const mine = await voiceOf(f.aUser.userId, 'telegram');
  const other = await voiceOf(f.aAdmin.userId, 'telegram');
  // Не отвязка: расшифровки на месте.
  await runIdentityEvent(tgUpdate({ from: 777101, text: '/lang' }));
  expect(await count('hdh_call_transcripts')).toBe(2);
  await runIdentityEvent(tgUpdate({ from: 777101, text: '/unlink' }));
  const left = (await pools.root.query(`select attachment_id from hdh_call_transcripts`)).rows.map((r) => r.attachment_id);
  expect(left).toEqual([other]);
  expect(left).not.toContain(mine);
});
