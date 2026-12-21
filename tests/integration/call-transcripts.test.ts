import { mkdtempSync, readdirSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { bindCall } from '@/modules/hdh/api/calls';
import { runTranscriptionJob } from '@/modules/hdh/api/recording-jobs';
import { readTranscript, requestTranscription, transcriptOf } from '@/modules/hdh/api/recordings';
import { MemoryPbx, MemoryTranscriber, setPbxForTests, setTranscriberForTests } from '@/modules/hdh/testing';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { channelAccount } from './helpers/history';
import { auditCount, endedCallWithRecording, pbxAccount, setSetting } from './helpers/recordings';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C7, поток А, задачи 5-6 (ТЗ 19.11, CH-50, CH-30; план C7, решения 5-7, 9; ответы владельца 0272, пункты 2-4;
// C7-I4, C7-I5; решение 0273): расшифровка только по нажатию сотрудника линии, фоновой задачей; звук идёт потоком
// от АТС или из хранилища вложений прямо в сервис расшифровки и нигде не сохраняется; текст и итог машинные, только
// в отдельной таблице, каждое открытие текста в журнале аудита.

const box = channelsPerTest();
const SYSTEM = { type: 'system', job: 'channel.transcribe' } as const;
const SECRET_TEXT = 'Клиент диктует номер договора СЕКРЕТ-РАСШИФРОВКИ-77';
const SECRET_SUMMARY = 'Итог: клиент просит перезвонить ИТОГ-СЕКРЕТ-88';
const URL1 = 'https://smartup.onpbx.ru/records/t1.mp3';
const AUDIO = new Uint8Array(10_000).fill(3);
const LAST = { retryCount: 3, retryLimit: 3 };
const FIRST = { retryCount: 0, retryLimit: 3 };

let pbx: MemoryPbx;
let transcriber: MemoryTranscriber;
let f: Fixture;
let account: { accountId: string; key: string };
let calls = 0;

beforeEach(async () => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
  transcriber = new MemoryTranscriber();
  transcriber.text = SECRET_TEXT;
  transcriber.summary = SECRET_SUMMARY;
  transcriber.durationS = 50;
  setTranscriberForTests(transcriber);
  f = await seedTwoOrgs();
  await setSetting('telephony.recording', true);
  await setSetting('telephony.transcription', true);
  account = await pbxAccount();
});
afterEach(() => {
  setPbxForTests(null);
  setTranscriberForTests(null);
});

async function recordedCall(url = URL1) {
  calls += 1;
  const uuid = `tr-${calls}`;
  pbx.known.add(uuid);
  pbx.recordings.set(url, { bytes: AUDIO, contentType: 'audio/mpeg' });
  return endedCallWithRecording(account, uuid, url, `99890111${String(500 + calls).padStart(4, '0')}`);
}

const jobsOf = () => box.jobs.sent.filter((j) => j.name === 'channel.transcribe');

test('CC1.36. Запрет закрывает готовый текст и повторный запрос, старая задача не открывает аудио', async () => {
  const ctx = staffCtx(f.l1);
  const completed = { callId: (await recordedCall()).call_id };
  const queued = { callId: (await recordedCall()).call_id };
  const done = await requestTranscription(ctx, completed);
  expect(await runTranscriptionJob(SYSTEM, { transcriptId: done.transcriptId }, FIRST)).toBe('done');
  expect(await readTranscript(ctx, completed)).toMatchObject({ text: SECRET_TEXT });
  const pending = await requestTranscription(ctx, queued);
  const opened = pbx.opened;
  await pools.root.query('update hdh_calls set cc1_media_blocked=true where call_id=any($1::uuid[])',
    [[completed.callId, queued.callId]]);
  for (const source of [completed, queued]) {
    expect(await readTranscript(ctx, source)).toBeNull();
    expect(await transcriptOf(ctx, source)).toBeNull();
    await expect(requestTranscription(ctx, source)).rejects.toMatchObject({ code: 'no_recording' });
  }
  expect(await runTranscriptionJob(SYSTEM, { transcriptId: pending.transcriptId }, FIRST)).toBe('failed');
  expect(await runTranscriptionJob(SYSTEM, { transcriptId: pending.transcriptId }, LAST)).toBe('skipped');
  expect(pbx.opened).toBe(opened);
  expect(transcriber.calls).toHaveLength(1);
  expect(jobsOf()).toHaveLength(2);
});
const rows = () => pools.root.query(`select * from hdh_call_transcripts order by created_on`).then((r) => r.rows);

/** Голосовое сообщение клиента в обращении: сообщение и чистое вложение audio/ogg в хранилище. */
async function voiceAttachment(opts: { scan?: string; mime?: string; quarantine?: boolean; source?: string } = {}): Promise<string> {
  const ticketId = f.tickets.aOrg.ticketId;
  const [message] = (
    await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source) values ($1, $2, $3, 'client', 'Голосовое сообщение', $4) returning message_id`, [
      f.orgA.orgId,
      ticketId,
      f.aUser.userId,
      opts.source ?? 'telegram',
    ])
  ).rows;
  const id = (await pools.root.query(`select uuidv7() as id`)).rows[0].id as string;
  const key = opts.quarantine ? `quarantine/${id}` : `files/${f.orgA.orgId}/${id}`;
  await pools.root.query(
    `insert into hdt_attachments (attachment_id, org_id, ticket_id, message_id, uploader_id, storage_key, file_name, mime, size, scan_status) values ($1, $2, $3, $4, $5, $6, 'voice-1.ogg', $7, $8, $9)`,
    [id, f.orgA.orgId, ticketId, message.message_id, f.aUser.userId, key, opts.mime ?? 'audio/ogg', AUDIO.byteLength, opts.scan ?? 'clean'],
  );
  box.storage.seed(key, AUDIO);
  return id;
}

test('П20, П24. Отзыв до передачи закрывает поток, отзыв во время обработки исключает запись текста', async () => {
  for (const before of [true, false]) {
    await setSetting('telephony.transcription', true);
    const call = await recordedCall();
    const { transcriptId } = await requestTranscription(staffCtx(f.l1), { callId: call.call_id });
    if (before) {
      const open = pbx.openRecording.bind(pbx);
      vi.spyOn(pbx, 'openRecording').mockImplementationOnce(async (url) => {
        const stream = await open(url);
        await setSetting('telephony.transcription', false);
        return stream;
      });
    } else {
      const run = transcriber.transcribe.bind(transcriber);
      vi.spyOn(transcriber, 'transcribe').mockImplementationOnce(async (source, options) => {
        const answer = await run(source, options);
        await setSetting('telephony.transcription', false);
        return answer;
      });
    }
    expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('failed');
    expect(transcriber.calls).toHaveLength(before ? 0 : 1);
    expect(pbx.closed).toBe(pbx.opened);
    expect((await rows()).at(-1)).toMatchObject({ state: 'failed', failure: 'disabled', body: null, summary: null });
    expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('skipped');
  }
});

test('П20, П24. Истечение срока закрывает старый текст без ожидания очистки', async () => {
  const call = await recordedCall();
  const ctx = staffCtx(f.l1);
  const source = { callId: call.call_id };
  const { transcriptId } = await requestTranscription(ctx, source);
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('done');
  await pools.root.query(
    "update hdh_call_transcripts set delete_after=now()-interval '1 second' where transcript_id=$1",
    [transcriptId],
  );
  expect(await readTranscript(ctx, source)).toBeNull();
  expect(await transcriptOf(ctx, source)).toBeNull();
  expect(await auditCount('call.transcript_read', call.call_id)).toBe(0);
});

test('звонок с записью: "Расшифровать" ставит задачу, задача пишет текст и итог, повторы без второй строки, секунды в учёте', async () => {
  const call = await recordedCall();
  const l1 = staffCtx(f.l1);
  await bindCall(l1, { callId: call.call_id, ticketNumber: f.tickets.aOrg.number, summary: 'Разговор о договоре.' });
  const first = await requestTranscription(l1, { callId: call.call_id });
  expect(first.state).toBe('pending');
  const again = await requestTranscription(l1, { callId: call.call_id });
  expect(again.transcriptId).toBe(first.transcriptId);
  expect(await rows()).toHaveLength(1);
  expect(await auditCount('call.transcript_requested', call.call_id)).toBe(1);
  expect(jobsOf()[0]?.data).toEqual({ transcriptId: first.transcriptId });
  expect(await runTranscriptionJob(SYSTEM, { transcriptId: first.transcriptId }, FIRST)).toBe('done');
  // Повтор задачи сервис второй раз не вызывает.
  expect(await runTranscriptionJob(SYSTEM, { transcriptId: first.transcriptId }, FIRST)).toBe('skipped');
  expect(transcriber.calls).toEqual([{ contentType: 'audio/mpeg', bytes: AUDIO.byteLength, language: null }]);
  expect(pbx.opened).toBe(1);
  expect(pbx.closed).toBe(1);
  const [row] = await rows();
  expect(row).toMatchObject({ state: 'done', body: SECRET_TEXT, summary: SECRET_SUMMARY, is_machine: true, provider: 'memory', duration_s: 50, requested_by: f.l1.userId, call_id: call.call_id, attachment_id: null });
  // Секунды расшифрованного звука в учёте категорией transcription, без оценки стоимости.
  const usage = (await pools.root.query(`select account_id, category, count, est_cost from hdh_channel_usage where category = 'transcription'`)).rows;
  expect(usage).toEqual([{ account_id: account.accountId, category: 'transcription', count: 50, est_cost: '0.0000' }]);
  // Состояние без текста и без записи в журнале; текст с пометкой "машинная" и записью call.transcript_read.
  expect(await transcriptOf(l1, { callId: call.call_id })).toEqual({ transcriptId: first.transcriptId, state: 'done', failure: null });
  expect(await auditCount('call.transcript_read')).toBe(0);
  expect(await readTranscript(l1, { callId: call.call_id })).toMatchObject({ state: 'done', text: SECRET_TEXT, summary: SECRET_SUMMARY, machine: true, durationS: 50 });
  expect(await readTranscript(staffCtx(f.care), { callId: call.call_id })).toMatchObject({ text: SECRET_TEXT });
  expect(await auditCount('call.transcript_read', call.call_id)).toBe(2);
});

test('C7-I5: текста и итога нет в переписке, событиях, уведомлениях, журнале, сырых событиях и очереди исходящих', async () => {
  const call = await recordedCall();
  const l1 = staffCtx(f.l1);
  await bindCall(l1, { callId: call.call_id, ticketNumber: f.tickets.aOrg.number, summary: 'Разговор.' });
  const { transcriptId } = await requestTranscription(l1, { callId: call.call_id });
  await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST);
  await readTranscript(l1, { callId: call.call_id });
  for (const table of ['hdt_ticket_messages', 'hdt_ticket_events', 'hdn_notifications', 'hdc_audit_log', 'hdh_inbound', 'hdn_outbox', 'hdh_calls', 'hdc_domain_events']) {
    const dump = JSON.stringify((await pools.root.query(`select * from ${table}`)).rows);
    expect(dump, table).not.toContain('СЕКРЕТ-РАСШИФРОВКИ');
    expect(dump, table).not.toContain('ИТОГ-СЕКРЕТ');
  }
  // Задача несёт только идентификатор.
  expect(JSON.stringify(box.jobs.sent)).not.toContain('СЕКРЕТ');
});

test('права: клиент, сотрудник вне линий и негодный ввод получают отказ; сервис не вызывается', async () => {
  const call = await recordedCall();
  await expect(requestTranscription(await clientCtx(f.aUser) as never, { callId: call.call_id })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(requestTranscription(staffCtx(await staffWithRole('product')), { callId: call.call_id })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(readTranscript(staffCtx(await staffWithRole('product')), { callId: call.call_id })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(requestTranscription(staffCtx(f.l1), { callId: 'x' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(requestTranscription(staffCtx(f.l1), { callId: call.call_id, attachmentId: call.call_id })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(requestTranscription(staffCtx(f.l1), { callId: '0192d2a4-0000-7000-8000-00000000abcd' })).rejects.toMatchObject({ code: 'not_found' });
  expect(await rows()).toHaveLength(0);
  expect(transcriber.calls).toHaveLength(0);
});

test('C7-I4: настройки выключены или сервис не подключён - запрос отклоняется, сервис не вызывается', async () => {
  const call = await recordedCall();
  const l1 = staffCtx(f.l1);
  await setSetting('telephony.transcription', false);
  await expect(requestTranscription(l1, { callId: call.call_id })).rejects.toMatchObject({ code: 'transcription_off' });
  // Звонок расшифровывается только при включённой записи.
  await setSetting('telephony.transcription', true);
  await setSetting('telephony.recording', false);
  await expect(requestTranscription(l1, { callId: call.call_id })).rejects.toMatchObject({ code: 'recording_off' });
  await setSetting('telephony.recording', true);
  // Звонок без записи.
  pbx.known.add('tr-plain');
  const plain = await endedCallWithRecording(account, 'tr-plain', null, '998901119999');
  await expect(requestTranscription(l1, { callId: plain.call_id })).rejects.toMatchObject({ code: 'no_recording' });
  // Сервис не задан окружением (TRANSCRIBER): "не подключён", кнопки нет.
  setTranscriberForTests(null);
  await expect(requestTranscription(l1, { callId: call.call_id })).rejects.toMatchObject({ code: 'transcriber_off' });
  expect(await rows()).toHaveLength(0);
  // Настройку выключили после запроса: задача ставит failed (disabled) и сервис не зовёт.
  setTranscriberForTests(transcriber);
  const { transcriptId } = await requestTranscription(l1, { callId: call.call_id });
  await setSetting('telephony.transcription', false);
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('failed');
  expect((await rows())[0]).toMatchObject({ state: 'failed', failure: 'disabled', body: null });
  expect(transcriber.calls).toHaveLength(0);
  expect(pbx.opened).toBe(0);
});

test('отказ сервиса: повтор по правилам очереди, после последней попытки failed; сотрудник повторяет', async () => {
  const call = await recordedCall();
  const l1 = staffCtx(f.l1);
  const { transcriptId } = await requestTranscription(l1, { callId: call.call_id });
  transcriber.failWith = 'failed';
  await expect(runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).rejects.toThrow();
  expect((await rows())[0]).toMatchObject({ state: 'pending' });
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, LAST)).toBe('failed');
  expect((await rows())[0]).toMatchObject({ state: 'failed', failure: 'failed', body: null });
  expect(pbx.opened).toBe(pbx.closed);
  // Повтор сотрудником: та же строка снова pending, запись в журнале, новая задача.
  transcriber.failWith = null;
  const retry = await requestTranscription(staffCtx(f.care), { callId: call.call_id });
  expect(retry).toMatchObject({ transcriptId, state: 'pending' });
  expect(await rows()).toHaveLength(1);
  expect((await rows())[0].requested_by).toBe(f.care.userId);
  expect(await auditCount('call.transcript_requested', call.call_id)).toBe(2);
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('done');
  // Предел размера сервиса: окончательный отказ без повторов.
  const big = await recordedCall('https://smartup.onpbx.ru/records/big.mp3');
  const second = await requestTranscription(l1, { callId: big.call_id });
  transcriber.failWith = 'too_large';
  expect(await runTranscriptionJob(SYSTEM, { transcriptId: second.transcriptId }, FIRST)).toBe('failed');
  expect((await rows())[1]).toMatchObject({ state: 'failed', failure: 'too_large' });
});

test('сбой посреди передачи записи: ни временных файлов, ни объектов в хранилище, поток закрыт, звука в базе нет', async () => {
  const url = 'https://smartup.onpbx.ru/records/broken.mp3';
  const call = await recordedCall(url);
  pbx.recordings.set(url, { bytes: AUDIO, contentType: 'audio/mpeg', breakAfter: 4096 });
  // Во время передачи другие процессы создают и удаляют файлы в системной папке.
  // У этого воркера своя пустая папка, в ней проверяем все файлы без исключений.
  const dir = mkdtempSync(join(tmpdir(), 'hub-transcript-'));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmdirSync(dir);
  });
  for (const key of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(key, dir);
  expect(tmpdir()).toBe(dir);
  const objectsBefore = [...box.storage.objects.keys()].sort();
  const { transcriptId } = await requestTranscription(staffCtx(f.l1), { callId: call.call_id });
  await expect(runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).rejects.toThrow();
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, LAST)).toBe('failed');
  expect(readdirSync(dir)).toEqual([]);
  expect([...box.storage.objects.keys()].sort()).toEqual(objectsBefore);
  expect(pbx.opened).toBe(2);
  expect(pbx.closed).toBe(2);
  expect((await rows())[0]).toMatchObject({ state: 'failed', failure: 'failed', body: null, summary: null });
});

test('CH-30: голосовое вложение расшифровывается тем же путём из хранилища портала', async () => {
  const id = await voiceAttachment();
  const l1 = staffCtx(f.l1);
  // Запись звонков выключена: голосовое сообщение всё равно расшифровывается (нужна только настройка расшифровки).
  await setSetting('telephony.recording', false);
  const { transcriptId } = await requestTranscription(l1, { attachmentId: id });
  expect(await auditCount('call.transcript_requested', id)).toBe(1);
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('done');
  // Подсказка языка у голосового: язык обращения клиента (VC1-3, решение 0443).
  expect(transcriber.calls).toEqual([{ contentType: 'audio/ogg', bytes: AUDIO.byteLength, language: 'ru' }]);
  expect((await rows())[0]).toMatchObject({ state: 'done', attachment_id: id, call_id: null, body: SECRET_TEXT });
  expect(await readTranscript(l1, { attachmentId: id })).toMatchObject({ text: SECRET_TEXT, machine: true });
  expect(await auditCount('call.transcript_read', id)).toBe(1);
  // Вложение по-прежнему одно, копий звука нет.
  expect([...box.storage.objects.keys()].filter((key) => key.includes(id))).toHaveLength(1);
});

test('голосовое, которым открыто обращение из Telegram (вложение без сообщения): секунды в учёте аккаунта бота (проверка C7, С2)', async () => {
  const bot = await channelAccount('telegram_bot');
  const [ticket] = (
    await pools.root.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source) values ($1, $2, 'question', 'minor', 'p3', 'private', 'Голосовое', 'Голосовое', 'ru', 'telegram') returning ticket_id`,
      [f.orgA.orgId, f.aUser.userId],
    )
  ).rows;
  const [thread] = (await pools.root.query(`insert into hdh_threads (account_id, kind, external_id, user_id, org_id) values ($1, 'private', '700500', $2, $3) returning thread_id`, [bot, f.aUser.userId, f.orgA.orgId])).rows;
  await pools.root.query(`insert into hdh_ticket_links (ticket_id, thread_id) values ($1, $2)`, [ticket.ticket_id, thread.thread_id]);
  const id = (await pools.root.query(`select uuidv7() as id`)).rows[0].id as string;
  const key = `files/${f.orgA.orgId}/${id}`;
  await pools.root.query(
    `insert into hdt_attachments (attachment_id, org_id, ticket_id, message_id, uploader_id, storage_key, file_name, mime, size, scan_status) values ($1, $2, $3, null, $4, $5, 'voice-1.ogg', 'audio/ogg', $6, 'clean')`,
    [id, f.orgA.orgId, ticket.ticket_id, f.aUser.userId, key, AUDIO.byteLength],
  );
  box.storage.seed(key, AUDIO);
  const { transcriptId } = await requestTranscription(staffCtx(f.l1), { attachmentId: id });
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('done');
  const usage = (await pools.root.query(`select account_id, count from hdh_channel_usage where category = 'transcription'`)).rows;
  expect(usage).toEqual([{ account_id: bot, count: 50 }]);
});

test('CH-30: вложение в карантине, с вирусом или не звук не отправляется', async () => {
  const l1 = staffCtx(f.l1);
  const quarantined = await voiceAttachment({ scan: 'pending', quarantine: true });
  const infected = await voiceAttachment({ scan: 'infected', quarantine: true });
  const image = await voiceAttachment({ mime: 'image/png' });
  for (const attachmentId of [quarantined, infected, image]) await expect(requestTranscription(l1, { attachmentId })).rejects.toMatchObject({ code: 'no_recording' });
  expect(await rows()).toHaveLength(0);
  expect(transcriber.calls).toHaveLength(0);
  // Вложение удалили после запроса: задача ставит failed (unavailable), сервис не вызывается.
  const gone = await voiceAttachment();
  const { transcriptId } = await requestTranscription(l1, { attachmentId: gone });
  await pools.root.query(`update hdt_attachments set scan_status = 'infected' where attachment_id = $1`, [gone]);
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('failed');
  expect((await rows())[0]).toMatchObject({ state: 'failed', failure: 'unavailable' });
  expect(transcriber.calls).toHaveLength(0);
});
