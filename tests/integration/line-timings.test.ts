import { beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { LINE_TIMINGS_DEFAULT, readLineTimings, saveLineTimings } from '@/modules/hdt/api/timings';
import { liveSlaMinutes } from '@/modules/hdt/core/sla';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Сроки линий и каналов одной формой (план HDR2, 1.1 и 1.2; FR-LINE-06, решения 0040, 0348, 0460, 85): вторая линия,
// продажи, живой чат, перезвон, "Неопознанные" и мини-игра ожидания.

const EMPTY = { p1: '', p2: '', p3: '', p4: '' };
const FORM = { pickup: EMPTY, sales: '15', live: '3', callback: '30', unidentified: '4', waitGame: { enabled: false, seconds: '10' } };

let f: Fixture;
let admin: ReturnType<typeof staffCtx>;
beforeEach(async () => {
  f = await seedTwoOrgs();
  admin = staffCtx(f.adminStaff);
});
const stored = () => pools.root.query(`select code, value from hdc_settings where code like 'sla.%' or code in ('lines.pickup_minutes', 'chat.wait_game') order by code`).then((r) => Object.fromEntries(r.rows.map((row) => [row.code, row.value])));
const audited = () => pools.root.query(`select object_id from hdc_audit_log where action = 'settings.changed' order by object_id`).then((r) => r.rows.map((row) => row.object_id));

test('без сохранённых значений действуют умолчания', async () => {
  expect(await readLineTimings(admin)).toEqual({ pickup: { p1: null, p2: null, p3: null, p4: null }, sales: 15, live: 3, callback: 30, unidentified: 4, waitGame: { enabled: false, seconds: 10 } });
  expect(LINE_TIMINGS_DEFAULT).toEqual({ sales: 15, live: 3, callback: 30, unidentified: 4 });
});

test('все сроки одной отправкой: расчёт берёт новое значение, в журнале только изменённое', async () => {
  await saveLineTimings(admin, { ...FORM, pickup: { ...EMPTY, p1: '15' }, live: '5', callback: '45', unidentified: '8' });
  expect(await stored()).toMatchObject({ 'lines.pickup_minutes': { p1: 15 }, 'sla.live_first_response_minutes': 5, 'sla.callback_minutes': 45, 'sla.unidentified_bind_hours': 8, 'sla.sales_first_response_minutes': 15 });
  expect(await readLineTimings(admin)).toMatchObject({ pickup: { p1: 15, p2: null }, live: 5, callback: 45, unidentified: 8 });
  // Пересчёт идёт и в транзакции сотрудника: новый срок чата виден и там (решение 0566).
  expect(await withActor(f.l1.actor, liveSlaMinutes)).toBe(5);
  await pools.root.query(`delete from hdc_settings`);
  const before = (await audited()).length;
  await saveLineTimings(admin, FORM);
  await saveLineTimings(admin, { ...FORM, live: '4' });
  expect((await audited()).length - before).toBe(7);
  // Пустое поле второй линии возвращает срок первого ответа.
  await saveLineTimings(admin, { ...FORM, pickup: { ...EMPTY, p2: '60' } });
  await saveLineTimings(admin, FORM);
  expect((await readLineTimings(admin)).pickup).toEqual({ p1: null, p2: null, p3: null, p4: null });
});

test('негодное значение называет поле, ничего не сохраняется', async () => {
  const wrong: [string, object][] = [
    ['pickup.p1', { pickup: { ...EMPTY, p1: '0' } }],
    ['pickup.p4', { pickup: { ...EMPTY, p4: '1.5' } }],
    ['sales', { sales: '481' }],
    ['live', { live: '121' }],
    ['callback', { callback: '4' }],
    ['unidentified', { unidentified: '' }],
    ['waitGame.seconds', { waitGame: { enabled: true, seconds: '5' } }],
  ];
  for (const [field, change] of wrong) await expect(saveLineTimings(admin, { ...FORM, ...change }), field).rejects.toMatchObject({ code: 'invalid_input', fields: [field] });
  expect(await stored()).toEqual({});
});

test('читает и меняет только администратор, изменение требует свежего входа', async () => {
  for (const member of [f.l1, f.care]) {
    await expect(readLineTimings(staffCtx(member))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(saveLineTimings(staffCtx(member), FORM)).rejects.toMatchObject({ code: 'forbidden' });
  }
  await expect(saveLineTimings({ ...admin, freshAuthAt: new Date(Date.now() - 901e3) }, FORM)).rejects.toMatchObject({ code: 'stale_session' });
  expect(await stored()).toEqual({});
});
