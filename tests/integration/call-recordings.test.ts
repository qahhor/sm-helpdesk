import { afterEach, beforeEach, expect, test } from 'vitest';
import { recordingSettings, saveRecordingSettings } from '@/modules/hdh/api/recordings';
import { MemoryPbx, setPbxForTests } from '@/modules/hdh/testing';
import { staffCtx } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { auditCount, endedCallWithRecording, nowS, pbxAccount, postPbx, setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C7, поток А, задачи 1-2 (ТЗ 19.11, CH-45, CH-49; план C7, решения 1, 2, 8; C7-I4, C7-I5; решения 0272, 0273):
// ссылка на запись из события call-end хранится только при включённой настройке, зашифрованной, в отдельной таблице;
// из сырого события она стирается в той же транзакции. Включает запись только администратор со свежим входом и
// основанием, каждое включение и выключение в журнале аудита.

channelsPerTest();
let pbx: MemoryPbx;
beforeEach(() => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
});
afterEach(() => setPbxForTests(null));

const URL1 = 'https://smartup.onpbx.ru/records/2026/12/08/abc.mp3?key=secret-token';

test('C7-I4: запись выключена - ссылка из call-end не хранится нигде', async () => {
  const account = await pbxAccount();
  pbx.known.add('rec-off');
  const call = await endedCallWithRecording(account, 'rec-off', URL1);
  expect(call.status).toBe('ended');
  expect((await pools.root.query(`select count(*)::int as n from hdh_call_recordings`)).rows[0].n).toBe(0);
  const raws = (await pools.root.query(`select raw from hdh_inbound where account_id = $1`, [account.accountId])).rows;
  for (const row of raws) {
    expect(JSON.stringify(row.raw)).not.toContain('onpbx.ru/records');
    expect(row.raw).not.toHaveProperty('recording');
  }
});

test('запись включена: ссылка зашифрована в hdh_call_recordings, из сырого события стёрта, повтор без второй строки', async () => {
  await setSetting('telephony.recording', true);
  const account = await pbxAccount();
  pbx.known.add('rec-on');
  const base = { uuid: 'rec-on', direction: 'inbound', caller: '998901110302', callee: '101' };
  const end = { event: 'call-end', ...base, date: nowS(), call_duration: '60', dialog_duration: '50', download_url: URL1 };
  // До разбора: в сыром событии ссылка только зашифрованной, открытой ссылки в базе нет.
  expect((await postPbx(account.key, end)).status).toBe(200);
  const [before] = (await pools.root.query(`select raw from hdh_inbound where external_event_id = 'c:rec-on:end'`)).rows;
  expect(JSON.stringify(before.raw)).not.toContain('onpbx.ru');
  expect(before.raw.recording).toMatch(/^v1\./);
  // Повтор того же события вебхуком: второй строки события нет.
  expect((await postPbx(account.key, end)).status).toBe(200);
  const { processInbound } = await import('@/modules/hdh/api/jobs');
  const [row] = (await pools.root.query(`select inbound_id from hdh_inbound where external_event_id = 'c:rec-on:end'`)).rows;
  await processInbound({ type: 'system', job: 'channel.inbound' }, row.inbound_id as string);
  const call = (await pools.root.query(`select call_id, status from hdh_calls where external_call_id = 'rec-on'`)).rows[0];
  expect(call.status).toBe('ended');
  const recordings = (await pools.root.query(`select call_id, sealed_url, delete_after - received_on as keep from hdh_call_recordings`)).rows;
  expect(recordings).toHaveLength(1);
  expect(recordings[0].call_id).toBe(call.call_id);
  expect(recordings[0].sealed_url).toMatch(/^v1\./);
  expect(recordings[0].sealed_url).not.toContain('onpbx');
  expect(recordings[0].keep.days).toBe(365);
  const [after] = (await pools.root.query(`select raw from hdh_inbound where external_event_id = 'c:rec-on:end'`)).rows;
  expect(after.raw).not.toHaveProperty('recording');
  expect(JSON.stringify(after.raw)).not.toContain('onpbx.ru/records');
  // Ссылки нет в строке звонка и в журнале аудита.
  expect(JSON.stringify((await pools.root.query(`select * from hdh_calls`)).rows)).not.toContain('onpbx.ru/records');
  expect(JSON.stringify((await pools.root.query(`select diff from hdc_audit_log`)).rows)).not.toContain('onpbx.ru/records');
});

test('ссылка не https или слишком длинная не хранится; срок хранения из настройки', async () => {
  await setSetting('telephony.recording', true);
  await setSetting('telephony.keep_days', 90);
  const account = await pbxAccount();
  pbx.known.add('rec-http');
  pbx.known.add('rec-90');
  await endedCallWithRecording(account, 'rec-http', 'http://smartup.onpbx.ru/1.mp3', '998901110303');
  expect((await pools.root.query(`select count(*)::int as n from hdh_call_recordings`)).rows[0].n).toBe(0);
  await endedCallWithRecording(account, 'rec-90', URL1, '998901110304');
  const [row] = (await pools.root.query(`select delete_after - received_on as keep from hdh_call_recordings`)).rows;
  expect(row.keep.days).toBe(90);
});

test('выключение записи между приёмом и разбором: ссылка стирается, строки нет', async () => {
  await setSetting('telephony.recording', true);
  const account = await pbxAccount();
  pbx.known.add('rec-late');
  const base = { uuid: 'rec-late', direction: 'inbound', caller: '998901110305', callee: '101' };
  await postPbx(account.key, { event: 'call-end', ...base, date: nowS(), call_duration: '60', dialog_duration: '50', download_url: URL1 });
  await setSetting('telephony.recording', false);
  const { processInbound } = await import('@/modules/hdh/api/jobs');
  const [row] = (await pools.root.query(`select inbound_id from hdh_inbound where external_event_id = 'c:rec-late:end'`)).rows;
  await processInbound({ type: 'system', job: 'channel.inbound' }, row.inbound_id as string);
  expect((await pools.root.query(`select count(*)::int as n from hdh_call_recordings`)).rows[0].n).toBe(0);
  const [after] = (await pools.root.query(`select raw from hdh_inbound where inbound_id = $1`, [row.inbound_id])).rows;
  expect(after.raw).not.toHaveProperty('recording');
});

test('настройки: только admin со свежим входом; включение с основанием; обе смены в журнале', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  expect(await recordingSettings(admin)).toMatchObject({ recording: false, transcription: false, keepDays: 365, hosts: [], transcriber: false });
  await expect(saveRecordingSettings(staffCtx(f.l1), { recording: true, transcription: false, reason: 'Заключение юриста 08.12.2026', keepDays: 365, hosts: '' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveRecordingSettings(staffCtx(f.care), { recording: true, transcription: false, reason: 'Заключение юриста 08.12.2026', keepDays: 365, hosts: '' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveRecordingSettings({ ...admin, freshAuthAt: new Date(0) }, { recording: true, transcription: false, reason: 'Заключение юриста 08.12.2026', keepDays: 365, hosts: '' })).rejects.toMatchObject({
    code: 'stale_session',
  });
  // Без основания запись не включается.
  await expect(saveRecordingSettings(admin, { recording: true, transcription: false, reason: '', keepDays: 365, hosts: '' })).rejects.toMatchObject({ code: 'reason_required' });
  await expect(saveRecordingSettings(admin, { recording: false, transcription: true, reason: ' ', keepDays: 365, hosts: '' })).rejects.toMatchObject({ code: 'reason_required' });
  expect(await auditCount('channel.recording_changed')).toBe(0);
  await saveRecordingSettings(admin, { recording: true, transcription: true, reason: 'Заключение юриста N 12 от 08.12.2026', warningConfigured: true, keepDays: 180, hosts: 'records.onpbx.ru, cdn.onpbx.ru' });
  expect(await recordingSettings(admin)).toMatchObject({ recording: true, transcription: true, keepDays: 180, hosts: ['records.onpbx.ru', 'cdn.onpbx.ru'] });
  const audit = (await pools.root.query(`select action, object_type, diff from hdc_audit_log where action in ('channel.recording_changed', 'channel.transcription_changed') order by action`)).rows;
  expect(audit).toEqual([
    { action: 'channel.recording_changed', object_type: 'setting', diff: { on: true, reason: 'Заключение юриста N 12 от 08.12.2026', warningConfigured: true } },
    { action: 'channel.transcription_changed', object_type: 'setting', diff: { on: true, reason: 'Заключение юриста N 12 от 08.12.2026' } },
  ]);
  // Сохранение без изменений не пишет второй записи; выключение без основания разрешено и пишется.
  await saveRecordingSettings(admin, { recording: true, transcription: true, reason: '', keepDays: 180, hosts: 'records.onpbx.ru, cdn.onpbx.ru' });
  expect(await auditCount('channel.recording_changed')).toBe(1);
  await saveRecordingSettings(admin, { recording: false, transcription: false, reason: '', keepDays: 180, hosts: '' });
  expect(await auditCount('channel.recording_changed')).toBe(2);
  expect(await auditCount('channel.transcription_changed')).toBe(2);
  expect(await recordingSettings(admin)).toMatchObject({ recording: false, transcription: false });
  // Неверные значения: срок вне пределов, узел не имя.
  await expect(saveRecordingSettings(admin, { recording: false, transcription: false, reason: '', keepDays: 5, hosts: '' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveRecordingSettings(admin, { recording: false, transcription: false, reason: '', keepDays: 365, hosts: 'https://evil.example/x' })).rejects.toMatchObject({ code: 'invalid_input' });
});

// Веха CA, поток Б, задача Б8 (решение 0296, ответ 10; план CA, решение 11): запись включается только с отметкой
// "предупреждение о записи настроено в АТС". Отметка попадает в запись аудита channel.recording_changed.
test('Б8: включение записи без отметки о предупреждении отказано, с отметкой проходит, отметка в журнале аудита', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const reason = 'Заключение юриста N 12 от 08.12.2026';
  await expect(saveRecordingSettings(admin, { recording: true, transcription: false, reason, keepDays: 365, hosts: '' })).rejects.toMatchObject({ code: 'warning_required' });
  await expect(saveRecordingSettings(admin, { recording: true, transcription: false, reason, warningConfigured: false, keepDays: 365, hosts: '' })).rejects.toMatchObject({ code: 'warning_required' });
  expect(await auditCount('channel.recording_changed')).toBe(0);
  expect(await recordingSettings(admin)).toMatchObject({ recording: false });
  // Расшифровка без записи отметки не требует: голос АТС предупреждает о записи, а не о расшифровке.
  await saveRecordingSettings(admin, { recording: false, transcription: true, reason, keepDays: 365, hosts: '' });
  await saveRecordingSettings(admin, { recording: true, transcription: true, reason, warningConfigured: true, keepDays: 365, hosts: '' });
  expect(await recordingSettings(admin)).toMatchObject({ recording: true, transcription: true });
  const audit = (await pools.root.query(`select diff from hdc_audit_log where action = 'channel.recording_changed'`)).rows;
  expect(audit).toEqual([{ diff: { on: true, reason, warningConfigured: true } }]);
  // Сохранение уже включённой записи и выключение отметки не требуют.
  await saveRecordingSettings(admin, { recording: true, transcription: true, reason: '', keepDays: 200, hosts: '' });
  await saveRecordingSettings(admin, { recording: false, transcription: false, reason: '', keepDays: 200, hosts: '' });
  expect(await auditCount('channel.recording_changed')).toBe(2);
});
