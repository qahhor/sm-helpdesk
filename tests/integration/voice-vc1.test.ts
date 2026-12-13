import { afterEach, beforeEach, expect, test } from 'vitest';
import { autoTranscribeVoice, runTranscriptionJob } from '@/modules/hdh/api/recording-jobs';
import { rateTranscript, readTranscript, recordingSettings, requestTranscription, saveRecordingSettings, voiceTranscriptStates } from '@/modules/hdh/api/recordings';
import { getChannelReport } from '@/modules/hdh/api/usage-view';
import { MemoryTranscriber, setTranscriberForTests } from '@/modules/hdh/testing';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { auditCount, setSetting } from './helpers/recordings';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План VC1 (голосовые сообщения и расшифровка): состояния расшифровок для плеера в ленте (VC1-1, решение 0441) и
// отметка качества расшифровки (VC1-2, решение 0442, миграции 0390-0391).

const box = channelsPerTest();
const SYSTEM = { type: 'system', job: 'channel.transcribe' } as const;
const AUDIO = new Uint8Array(2_000).fill(5);
const FIRST = { retryCount: 0, retryLimit: 3 };

let transcriber: MemoryTranscriber;
let f: Fixture;

beforeEach(async () => {
  transcriber = new MemoryTranscriber();
  transcriber.text = 'Salom, chek chiqmayapti';
  setTranscriberForTests(transcriber);
  f = await seedTwoOrgs();
  await setSetting('telephony.transcription', true);
});
afterEach(() => setTranscriberForTests(null));

/** Голосовое сообщение клиента из Telegram: сообщение и чистое вложение в хранилище. */
async function voice(mime = 'audio/ogg', opts: { source?: string; size?: number } = {}): Promise<string> {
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
  const key = `files/${f.orgA.orgId}/${id}`;
  await pools.root.query(
    `insert into hdt_attachments (attachment_id, org_id, ticket_id, message_id, uploader_id, storage_key, file_name, mime, size, scan_status) values ($1, $2, $3, $4, $5, $6, 'voice.ogg', $7, $8, 'clean')`,
    [id, f.orgA.orgId, ticketId, message.message_id, f.aUser.userId, key, mime, opts.size ?? AUDIO.byteLength],
  );
  box.storage.seed(key, AUDIO);
  return id;
}

async function transcribed(id: string): Promise<void> {
  const { transcriptId } = await requestTranscription(staffCtx(f.l1), { attachmentId: id });
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('done');
}

test('VC1-1: состояния расшифровок голосовых одной выборкой; вне линий и при выключенной расшифровке пусто', async () => {
  const done = await voice();
  const pending = await voice();
  const none = await voice();
  await transcribed(done);
  await requestTranscription(staffCtx(f.l1), { attachmentId: pending });
  const states = await voiceTranscriptStates(staffCtx(f.l1), [done, pending, none]);
  expect(Object.fromEntries(states)).toEqual({ [done]: 'done', [pending]: 'pending' });
  expect((await voiceTranscriptStates(staffCtx(await staffWithRole('product')), [done])).size).toBe(0);
  expect((await voiceTranscriptStates(staffCtx(f.l1), ['не-идентификатор'])).size).toBe(0);
  await setSetting('telephony.transcription', false);
  expect((await voiceTranscriptStates(staffCtx(f.l1), [done])).size).toBe(0);
});

test('VC1-2: "Верно" и "Есть ошибки": одна отметка, смена отметки в журнале, повтор без записи', async () => {
  const id = await voice();
  await transcribed(id);
  const l1 = staffCtx(f.l1);
  await rateTranscript(l1, { source: { attachmentId: id }, quality: 'good' });
  expect(await auditCount('call.transcript_rated', id)).toBe(1);
  await rateTranscript(l1, { source: { attachmentId: id }, quality: 'good' });
  expect(await auditCount('call.transcript_rated', id)).toBe(1);
  // Коллега меняет отметку: она одна, последняя.
  await rateTranscript(staffCtx(f.care), { source: { attachmentId: id }, quality: 'poor' });
  expect(await auditCount('call.transcript_rated', id)).toBe(2);
  const [row] = (await pools.root.query(`select quality, quality_by, quality_on, state, requested_by from hdh_call_transcripts where attachment_id = $1`, [id])).rows;
  expect(row).toMatchObject({ quality: 'poor', quality_by: f.care.userId, state: 'done', requested_by: f.l1.userId });
  expect(row.quality_on).toBeInstanceOf(Date);
  expect(await readTranscript(l1, { attachmentId: id })).toMatchObject({ quality: 'poor' });
});

test('VC1-2: отметку нельзя поставить неготовой расшифровке, клиенту, сотруднику вне линий и с негодным значением', async () => {
  const id = await voice();
  await requestTranscription(staffCtx(f.l1), { attachmentId: id });
  await expect(rateTranscript(staffCtx(f.l1), { source: { attachmentId: id }, quality: 'good' })).rejects.toMatchObject({ code: 'not_found' });
  const { transcriptId } = (await pools.root.query(`select transcript_id as "transcriptId" from hdh_call_transcripts where attachment_id = $1`, [id])).rows[0];
  await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST);
  await expect(rateTranscript(await clientCtx(f.aUser), { source: { attachmentId: id }, quality: 'good' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(rateTranscript(staffCtx(await staffWithRole('product')), { source: { attachmentId: id }, quality: 'good' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(rateTranscript(staffCtx(f.l1), { source: { attachmentId: id }, quality: 'excellent' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await auditCount('call.transcript_rated', id)).toBe(0);
});

test('VC1-2: база не даёт сотруднику при отметке поменять текст, состояние или поставить отметку неготовой строке', async () => {
  const id = await voice();
  await transcribed(id);
  const staffSql = async (sql: string) => {
    const client = await pools.app.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.actor_type', 'staff', true), set_config('app.user_id', $1, true)`, [f.l1.userId]);
      const out = await client.query(sql, [id, f.l1.userId]);
      await client.query('commit');
      return out.rowCount;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  };
  await expect(staffSql(`update hdh_call_transcripts set quality = 'good', quality_by = $2, quality_on = now(), body = 'подменённый текст' where attachment_id = $1`)).rejects.toThrow();
  await expect(staffSql(`update hdh_call_transcripts set quality = 'good', quality_by = $2, quality_on = now(), requested_by = null where attachment_id = $1`)).rejects.toThrow();
  const pending = await voice();
  await requestTranscription(staffCtx(f.l1), { attachmentId: pending });
  // Неготовую строку политика отметки не видит: 0 строк (повтор failed -> pending и отметка разделены).
  expect(await staffSql(`update hdh_call_transcripts set quality = 'good', quality_by = $2, quality_on = now() where attachment_id = '${pending}' and $1::uuid is not null`)).toBe(0);
  const [row] = (await pools.root.query(`select quality, body from hdh_call_transcripts where attachment_id = $1`, [id])).rows;
  expect(row).toMatchObject({ quality: null, body: 'Salom, chek chiqmayapti' });
});

test('VC1-2: отчёт "Каналы" показывает отметки за период по сервису и языку', async () => {
  const a = await voice();
  const b = await voice();
  await transcribed(a);
  await transcribed(b);
  await rateTranscript(staffCtx(f.l1), { source: { attachmentId: a }, quality: 'good' });
  await rateTranscript(staffCtx(f.l1), { source: { attachmentId: b }, quality: 'poor' });
  // Период по дням часового пояса портала: вчера-завтра по UTC накрывает "сейчас" в любом поясе.
  const day = (shift: number) => new Date(Date.now() + shift * 86_400_000).toISOString().slice(0, 10);
  const report = await getChannelReport(staffCtx(f.l1), { period: 'custom', from: day(-1), to: day(1) });
  expect(report.transcriptQuality).toEqual([{ provider: 'memory', language: 'ru', good: 1, poor: 1 }]);
});

const SCAN = { type: 'system', job: 'attachment.scan' } as const;
const transcriptOf = async (id: string) => (await pools.root.query(`select state, requested_by from hdh_call_transcripts where attachment_id = $1`, [id])).rows;
const queued = () => box.jobs.sent.filter((job) => job.name === 'channel.transcribe').length;

test('VC1-3: авто-расшифровка голосового из канала только при включённой настройке, система ставит строку и задачу', async () => {
  const id = await voice();
  // Настройка выключена (по умолчанию): ничего не происходит.
  expect(await autoTranscribeVoice(SCAN, { attachmentId: id })).toBe('off');
  expect(await transcriptOf(id)).toEqual([]);
  await setSetting('telephony.voice_auto', true);
  expect(await autoTranscribeVoice(SCAN, { attachmentId: id })).toBe('queued');
  expect(await transcriptOf(id)).toEqual([{ state: 'pending', requested_by: null }]);
  expect(queued()).toBe(1);
  expect(await auditCount('call.transcript_requested', id)).toBe(1);
  const [entry] = (await pools.root.query(`select actor_type, diff from hdc_audit_log where action = 'call.transcript_requested' and object_id = $1`, [id])).rows;
  expect(entry).toMatchObject({ actor_type: 'system', diff: { auto: true } });
  // Повтор (вторая проверка того же файла): вторая строка и задача не появляются.
  expect(await autoTranscribeVoice(SCAN, { attachmentId: id })).toBe('exists');
  expect(queued()).toBe(1);
  // Язык подсказки: язык обращения клиента.
  const [{ transcript_id: transcriptId }] = (await pools.root.query(`select transcript_id from hdh_call_transcripts where attachment_id = $1`, [id])).rows;
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('done');
  expect(transcriber.calls.at(-1)?.language).toBe('ru');
  // Сама расшифровка выключена: авто тоже не работает, хотя настройка стоит.
  const other = await voice();
  await setSetting('telephony.transcription', false);
  expect(await autoTranscribeVoice(SCAN, { attachmentId: other })).toBe('off');
  expect(await transcriptOf(other)).toEqual([]);
});

test('VC1-3: не каналы, не звук, крупный файл и неизвестное вложение не расшифровываются сами; язык uz', async () => {
  await setSetting('telephony.voice_auto', true);
  const portal = await voice('audio/ogg', { source: 'portal' });
  const big = await voice('audio/ogg', { size: 20_000_001 });
  const image = await voice('image/png');
  for (const attachmentId of [portal, big, image]) expect(await autoTranscribeVoice(SCAN, { attachmentId })).toBe('skipped');
  expect(await autoTranscribeVoice(SCAN, { attachmentId: '00000000-0000-7000-8000-000000000000' })).toBe('skipped');
  await expect(autoTranscribeVoice(SCAN, { attachmentId: 'не-идентификатор' })).rejects.toThrow();
  expect(queued()).toBe(0);
  // Узбекское обращение: подсказка uz.
  await pools.root.query(`update hdt_tickets set locale = 'uz' where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  const uz = await voice('audio/ogg', { source: 'whatsapp' });
  expect(await autoTranscribeVoice(SCAN, { attachmentId: uz })).toBe('queued');
  const [{ transcript_id: transcriptId }] = (await pools.root.query(`select transcript_id from hdh_call_transcripts where attachment_id = $1`, [uz])).rows;
  expect(await runTranscriptionJob(SYSTEM, { transcriptId }, FIRST)).toBe('done');
  expect(transcriber.calls.at(-1)?.language).toBe('uz');
});

test('VC1-3: настройку включает администратор с основанием, только вместе с расшифровкой, смена в журнале', async () => {
  const admin = staffCtx(f.adminStaff);
  const base = { recording: false, transcription: true, reason: '', keepDays: 365, hosts: '' };
  expect(await recordingSettings(admin)).toMatchObject({ voiceAuto: false });
  await expect(saveRecordingSettings(admin, { ...base, voiceAuto: true })).rejects.toMatchObject({ code: 'reason_required' });
  await saveRecordingSettings(admin, { ...base, voiceAuto: true, reason: 'Заключение юриста N 14 от 12.12.2026' });
  expect(await recordingSettings(admin)).toMatchObject({ transcription: true, voiceAuto: true });
  expect(await auditCount('channel.voice_auto_changed')).toBe(1);
  // Выключение расшифровки выключает и авто-расшифровку.
  await saveRecordingSettings(admin, { ...base, transcription: false, voiceAuto: true });
  expect(await recordingSettings(admin)).toMatchObject({ transcription: false, voiceAuto: false });
  expect(await auditCount('channel.voice_auto_changed')).toBe(2);
});
