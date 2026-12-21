import { afterEach, beforeEach, expect, test } from 'vitest';
import { recordingResponse } from '@/modules/hdh/api/recordings';
import { MemoryPbx, setPbxForTests } from '@/modules/hdh/testing';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { auditCount, endedCallWithRecording, pbxAccount, setSetting } from './helpers/recordings';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C7, поток А, задача 3 (ТЗ 19.16 GET /api/calls/{id}/recording, CH-49, C-T11; план C7, решения 3, 4; C7-I2,
// C7-I3, C7-I9; решение 0273): прослушивание только сотрудником линии при включённой записи, перенаправлением на узел
// АТС без кеша и без адреса страницы, ровно одна запись аудита на каждое прослушивание. Любой отказ - одинаковое
// "не найдено" без записи аудита и без ссылки.

channelsPerTest();
let pbx: MemoryPbx;
let f: Fixture;
let account: { accountId: string; key: string };
const URL1 = 'https://smartup.onpbx.ru/records/1.mp3?key=t1';
const own = new Headers({ 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' });

beforeEach(async () => {
  pbx = new MemoryPbx();
  setPbxForTests(pbx);
  f = await seedTwoOrgs();
  await setSetting('telephony.recording', true);
  account = await pbxAccount();
});
afterEach(() => setPbxForTests(null));

let callers = 0;
async function callWith(url: string | null, uuid: string) {
  pbx.known.add(uuid);
  callers += 1;
  return endedCallWithRecording(account, uuid, url, `99890111${String(400 + callers).padStart(4, '0')}`);
}

const expectDenied = async (response: Response) => {
  expect(response.status).toBe(404);
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.get('cache-control')).toBe('no-store');
};

test('CC1.36. После запрета ранее доступную запись не открыть повторно', async () => {
  const call = await callWith(URL1, 'listen-before-denial');
  const ctx = staffCtx(f.l1);
  expect((await recordingResponse(ctx, call.call_id, own)).status).toBe(303);
  await pools.root.query('update hdh_calls set cc1_media_blocked=true where call_id=$1', [call.call_id]);
  await expectDenied(await recordingResponse(ctx, call.call_id, own));
  expect(await auditCount('call.recording_listened', call.call_id)).toBe(1);
});

test('C7-I2: без сессии, клиент, AI-сотрудник, сотрудник вне линий, негодный идентификатор - "не найдено" без аудита', async () => {
  const call = await callWith(URL1, 'listen-a');
  const product = staffCtx(await staffWithRole('product'));
  await expectDenied(await recordingResponse(null, call.call_id, own));
  await expectDenied(await recordingResponse(await clientCtx(f.aUser), call.call_id, own));
  await expectDenied(await recordingResponse({ actor: { type: 'agent', tokenId: '00000000-0000-7000-8000-000000000001' } } as never, call.call_id, own));
  await expectDenied(await recordingResponse(product, call.call_id, own));
  await expectDenied(await recordingResponse(staffCtx(f.l1), 'not-a-uuid', own));
  await expectDenied(await recordingResponse(staffCtx(f.l1), '0192d2a4-0000-7000-8000-00000000abcd', own));
  // Переход с чужого сайта и предзагрузка ссылки не пишут аудит.
  await expectDenied(await recordingResponse(staffCtx(f.l1), call.call_id, new Headers({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })));
  await expectDenied(await recordingResponse(staffCtx(f.l1), call.call_id, new Headers({ 'sec-purpose': 'prefetch', 'sec-fetch-site': 'same-origin' })));
  expect(await auditCount('call.recording_listened')).toBe(0);
});

test('C7-I3: сотрудник линии слушает - 303 на ссылку АТС, no-store, no-referrer, одна запись аудита на прослушивание', async () => {
  const call = await callWith(URL1, 'listen-b');
  for (const who of [f.l1, f.care]) {
    const response = await recordingResponse(staffCtx(who), call.call_id, own);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(URL1);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  }
  expect(await auditCount('call.recording_listened', call.call_id)).toBe(2);
  const [entry] = (await pools.root.query(`select actor_id, object_type, diff from hdc_audit_log where action = 'call.recording_listened' order by created_on limit 1`)).rows;
  expect(entry).toMatchObject({ actor_id: f.l1.userId, object_type: 'call' });
  // Ни ссылки, ни номера в записи аудита.
  expect(JSON.stringify(entry.diff ?? {})).not.toContain('onpbx');
  expect(JSON.stringify(entry.diff ?? {})).not.toContain('998');
});

test('настройка выключена и звонок без записи - "не найдено" без аудита', async () => {
  const withRecording = await callWith(URL1, 'listen-c');
  const without = await callWith(null, 'listen-d');
  await expectDenied(await recordingResponse(staffCtx(f.l1), without.call_id, own));
  await setSetting('telephony.recording', false);
  await expectDenied(await recordingResponse(staffCtx(f.l1), withRecording.call_id, own));
  expect(await auditCount('call.recording_listened')).toBe(0);
});

test('C7-I9: ссылка на чужой узел не выдаётся; узел из настройки разрешён', async () => {
  const evil = await callWith('https://evil.example/steal?to=smartup.onpbx.ru', 'listen-e');
  await expectDenied(await recordingResponse(staffCtx(f.l1), evil.call_id, own));
  const lookalike = await callWith('https://smartup.onpbx.ru.evil.example/1.mp3', 'listen-f');
  await expectDenied(await recordingResponse(staffCtx(f.l1), lookalike.call_id, own));
  expect(await auditCount('call.recording_listened')).toBe(0);
  const cdn = await callWith('https://records.onpbx.ru/2.mp3', 'listen-g');
  await expectDenied(await recordingResponse(staffCtx(f.l1), cdn.call_id, own));
  await setSetting('telephony.recording_hosts', ['records.onpbx.ru']);
  const response = await recordingResponse(staffCtx(f.l1), cdn.call_id, own);
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('https://records.onpbx.ru/2.mp3');
});

test('П20. После истечения срока даже свежая ссылка АТС не открывает запись до ночной очистки', async () => {
  const call = await callWith(URL1, 'expired-link');
  pbx.linkSupported = true;
  pbx.links.set('expired-link', URL1);
  await pools.root.query(
    "update hdh_call_recordings set received_on=now()-interval '40 days' where call_id=$1",
    [call.call_id],
  );
  const ctx = staffCtx(f.l1);
  expect((await recordingResponse(ctx, call.call_id, own)).status).toBe(303);
  await setSetting('telephony.keep_days', 30);
  await expectDenied(await recordingResponse(ctx, call.call_id, own));
  await setSetting('telephony.keep_days', 365);
  await pools.root.query("update hdh_call_recordings set delete_after=now()-interval '1 second' where call_id=$1", [call.call_id]);
  await expectDenied(await recordingResponse(ctx, call.call_id, own));
  expect(await auditCount('call.recording_listened', call.call_id)).toBe(1);
});

test('свежая ссылка от АТС по uuid, если метод есть; без него сохранённая', async () => {
  const call = await callWith(URL1, 'listen-h');
  pbx.linkSupported = true;
  pbx.links.set('listen-h', 'https://smartup.onpbx.ru/fresh/1.mp3?sig=new');
  const fresh = await recordingResponse(staffCtx(f.l1), call.call_id, own);
  expect(fresh.headers.get('location')).toBe('https://smartup.onpbx.ru/fresh/1.mp3?sig=new');
  // АТС ответила ошибкой: сохранённая ссылка.
  pbx.links.clear();
  const stored = await recordingResponse(staffCtx(f.l1), call.call_id, own);
  expect(stored.headers.get('location')).toBe(URL1);
  expect(await auditCount('call.recording_listened', call.call_id)).toBe(2);
});
