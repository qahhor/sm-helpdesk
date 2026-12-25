import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { loadSlaConfig, readSlaConfig, saveCalendar, saveHolidays, saveSlaPolicies, saveSlaPolicy } from '@/modules/hdr/api';
import { previewSla, saveSlaSettings } from '@/modules/hdt/api';
import { saveCategorySettings } from '@/modules/hdt/api/sla-settings';
import { captureQueries } from './helpers/bulk';
import { asActor, pools } from './helpers/db';
import { staffCtx } from './helpers/auth';
import { seedTwoOrgs } from './isolation/fixture';

const SYSTEM = { type: 'system', job: 'test:sla-config' } as const;

// Сроки и рабочий календарь (ТЗ, раздел 7.4, FR-SLA-01, FR-SLA-12; план M3, задача 2).

// Значения по умолчанию в коде: без строк таблиц действуют сроки раздела 7.4.
const restoreDefaults = () => pools.root.query(`delete from hdr_sla_policies; delete from hdr_business_calendars;`);

test('сроки и рабочее время по умолчанию совпадают с разделом 7.4', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  const config = await loadSlaConfig(f.aUser.actor);
  expect(config.policies).toEqual({
    p1: { firstResponseMinutes: 15, resolutionMinutes: 240, resolutionDays: null, clock: 'business' },
    p2: { firstResponseMinutes: 60, resolutionMinutes: 480, resolutionDays: null, clock: 'business' },
    p3: { firstResponseMinutes: 240, resolutionMinutes: null, resolutionDays: 2, clock: 'business' },
    p4: { firstResponseMinutes: 480, resolutionMinutes: null, resolutionDays: 5, clock: 'business' },
  });
  expect(config.calendar).toEqual({
    timeZone: 'Asia/Tashkent',
    week: { 0: null, 1: ['08:00', '20:00'], 2: ['08:00', '20:00'], 3: ['08:00', '20:00'], 4: ['08:00', '20:00'], 5: ['08:00', '20:00'], 6: ['09:00', '17:00'] },
    holidays: [],
    specialDays: {},
    dayNames: {},
  });
});

test('менять сроки и календарь может только администратор: в коде и в базе', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  await expect(saveSlaPolicy(staffCtx(f.l1), { priority: 'p2', firstResponseMinutes: 30, resolutionMinutes: 240, clock: 'business' })).rejects.toMatchObject({
    code: 'forbidden',
  });
  await saveSlaPolicy(staffCtx(f.adminStaff), { priority: 'p2', firstResponseMinutes: 60, resolutionMinutes: 480, clock: 'business' });
  for (const actor of [f.l1.actor, f.care.actor, f.aAdmin.actor, { type: 'system', job: 'test' } as const]) {
    expect((await asActor(pools.app, actor, (c) => c.query(`update hdr_sla_policies set first_response_minutes = 1`))).rowCount).toBe(0);
    await expect(
      asActor(pools.app, actor, (c) =>
        c.query(`insert into hdr_sla_policies (priority, first_response_minutes, resolution_minutes, calendar_id) select 'p1', 1, 1, calendar_id from hdr_business_calendars`),
      ),
    ).rejects.toThrow(/row-level security|duplicate key/);
    await expect(asActor(pools.app, actor, (c) => c.query(`delete from hdr_sla_policies`))).rejects.toThrow(/permission denied/);
  }
  await saveSlaPolicy(staffCtx(f.adminStaff), { priority: 'p1', firstResponseMinutes: 15, resolutionMinutes: 180, clock: '24x7' });
  expect((await loadSlaConfig(f.l1.actor)).policies.p1.clock).toBe('24x7');
  await restoreDefaults();
});

test('изменение сроков, графика и праздников пишется в журнал аудита', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await saveSlaPolicy(admin, { priority: 'p3', firstResponseMinutes: 120, resolutionDays: 3, clock: 'business' });
  await saveCalendar(admin, {
    timeZone: 'Asia/Tashkent',
    week: { 0: null, 1: ['08:00', '19:00'], 2: ['08:00', '20:00'], 3: ['08:00', '20:00'], 4: ['08:00', '20:00'], 5: ['08:00', '20:00'], 6: null },
  });
  await saveHolidays(admin, { year: 2027, dates: ['2027-01-01', '2027-03-21'] });
  await saveHolidays(admin, { year: 2026, dates: ['2026-12-08'] });
  const config = await loadSlaConfig(f.aUser.actor);
  expect(config.policies.p3).toEqual({ firstResponseMinutes: 120, resolutionMinutes: null, resolutionDays: 3, clock: 'business' });
  expect(config.calendar.week[6]).toBeNull();
  expect(config.calendar.holidays).toEqual(['2026-12-08', '2027-01-01', '2027-03-21']);
  // Повторное сохранение года заменяет его даты, другие годы не трогает.
  await saveHolidays(admin, { year: 2027, dates: ['2027-01-01'] });
  expect((await loadSlaConfig(f.aUser.actor)).calendar).toMatchObject({ holidays: ['2026-12-08', '2027-01-01'] });
  const audit = await pools.root.query(
    `select action, diff from hdc_audit_log where action like 'sla.%' and actor_id = $1 order by created_on, audit_id`,
    [f.adminStaff.userId],
  );
  expect(audit.rows.map((r) => r.action)).toEqual(['sla.policy_changed', 'sla.calendar_changed', 'sla.holidays_changed', 'sla.holidays_changed', 'sla.holidays_changed']);
  expect(audit.rows[0].diff).toMatchObject({ priority: 'p3', to: { firstResponseMinutes: 120, resolutionDays: 3 } });
  await restoreDefaults();
});

test('неверные значения отклоняются схемой', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const week = { 0: null, 1: ['08:00', '20:00'], 2: null, 3: null, 4: null, 5: null, 6: null };
  for (const bad of [
    () => saveSlaPolicy(admin, { priority: 'p2', firstResponseMinutes: 0, resolutionMinutes: 480, clock: 'business' }),
    () => saveSlaPolicy(admin, { priority: 'p2', firstResponseMinutes: 60, resolutionMinutes: 480, resolutionDays: 2, clock: 'business' }),
    () => saveSlaPolicy(admin, { priority: 'p5', firstResponseMinutes: 60, resolutionMinutes: 480, clock: 'business' }),
    () => saveCalendar(admin, { timeZone: 'Asia/Tashkent', week: { ...week, 1: ['20:00', '08:00'] } }),
    () => saveCalendar(admin, { timeZone: 'Mars/Olympus', week }),
    () => saveCalendar(admin, { timeZone: 'Asia/Tashkent', week: { ...week, 1: null } }),
    () => saveHolidays(admin, { year: 2027, dates: ['2026-12-31'] }),
    () => saveHolidays(admin, { year: 2027, dates: ['2027-01-01', '2027-01-01'] }),
    () => saveHolidays(admin, { year: 2027, dates: ['2027-02-30'] }),
    // Особые дни и названия (UX3, решение 0316): только даты года, часы по порядку, не в праздник, название до 80 знаков
    // и только у даты из списка.
    () => saveHolidays(admin, { year: 2027, dates: [], special: { '2026-12-27': ['09:00', '17:00'] } }),
    () => saveHolidays(admin, { year: 2027, dates: [], special: { '2027-03-07': ['17:00', '09:00'] } }),
    () => saveHolidays(admin, { year: 2027, dates: ['2027-03-21'], special: { '2027-03-21': ['09:00', '17:00'] } }),
    () => saveHolidays(admin, { year: 2027, dates: ['2027-03-21'], names: { '2027-03-21': 'а'.repeat(81) } }),
    () => saveHolidays(admin, { year: 2027, dates: ['2027-03-21'], names: { '2027-03-22': 'Не в списке' } }),
    () => saveSlaPolicies(admin, { p1: { firstResponseMinutes: 15, resolutionMinutes: 180, clock: 'business' } }),
  ])
    await expect(bad()).rejects.toMatchObject({ code: 'invalid_input' });
});

// --- UX3: особые дни, названия, четыре приоритета разом, проверка порядка сроков, предпросмотр (решение 0316) ---

const POLICIES = {
  p1: { firstResponseMinutes: 15, resolutionMinutes: 240, clock: 'business' },
  p2: { firstResponseMinutes: 60, resolutionMinutes: 480, clock: 'business' },
  p3: { firstResponseMinutes: 240, resolutionDays: 2, clock: 'business' },
  p4: { firstResponseMinutes: 480, resolutionDays: 5, clock: 'business' },
} as const;

test('особые дни и названия сохраняются вместе с праздниками года одной записью журнала', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await saveHolidays(admin, { year: 2026, dates: ['2026-12-31'], special: {}, names: {} });
  await saveHolidays(admin, {
    year: 2027,
    dates: ['2027-03-21'],
    special: { '2027-03-07': ['09:00', '17:00'], '2027-03-20': ['08:00', '15:00'] },
    names: { '2027-03-21': 'Навруз', '2027-03-07': 'Перенос' },
  });
  const calendar = (await loadSlaConfig(f.aUser.actor)).calendar;
  expect(calendar.holidays).toEqual(['2026-12-31', '2027-03-21']);
  expect(calendar.specialDays).toEqual({ '2027-03-07': ['09:00', '17:00'], '2027-03-20': ['08:00', '15:00'] });
  expect(calendar.dayNames).toEqual({ '2027-03-21': 'Навруз', '2027-03-07': 'Перенос' });
  // Повторное сохранение года заменяет его особые дни и названия, другие годы не трогает.
  await saveHolidays(admin, { year: 2027, dates: ['2027-01-01'], names: { '2027-01-01': 'Новый год' } });
  await saveHolidays(admin, { year: 2026, dates: ['2026-12-31'], special: { '2026-12-27': ['10:00', '14:00'] }, names: {} });
  const after = (await loadSlaConfig(f.aUser.actor)).calendar;
  expect(after.holidays).toEqual(['2026-12-31', '2027-01-01']);
  expect(after.specialDays).toEqual({ '2026-12-27': ['10:00', '14:00'] });
  expect(after.dayNames).toEqual({ '2027-01-01': 'Новый год' });
  const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'sla.holidays_changed' and actor_id = $1 order by created_on, audit_id`, [f.adminStaff.userId]);
  expect(audit.rows).toHaveLength(4);
  expect(audit.rows[1].diff).toMatchObject({
    year: 2027,
    to: ['2027-03-21'],
    special: { from: {}, to: { '2027-03-07': ['09:00', '17:00'], '2027-03-20': ['08:00', '15:00'] } },
    names: { from: {}, to: { '2027-03-21': 'Навруз', '2027-03-07': 'Перенос' } },
  });
  await restoreDefaults();
});

test('четыре приоритета сохраняются разом, журнал только по изменённым', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await saveSlaPolicies(admin, { ...POLICIES, p2: { firstResponseMinutes: 90, resolutionMinutes: 480, clock: 'business' }, p4: { firstResponseMinutes: 480, resolutionDays: 4, clock: '24x7' } });
  const config = await loadSlaConfig(f.aUser.actor);
  expect(config.policies.p2).toEqual({ firstResponseMinutes: 90, resolutionMinutes: 480, resolutionDays: null, clock: 'business' });
  expect(config.policies.p4).toEqual({ firstResponseMinutes: 480, resolutionMinutes: null, resolutionDays: 4, clock: '24x7' });
  expect(config.policies.p1).toEqual({ firstResponseMinutes: 15, resolutionMinutes: 240, resolutionDays: null, clock: 'business' });
  const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'sla.policy_changed' and actor_id = $1 order by created_on, audit_id`, [f.adminStaff.userId]);
  expect(audit.rows.map((r) => r.diff.priority)).toEqual(['p2', 'p4']);
  await expect(saveSlaPolicies(staffCtx(f.l1), POLICIES)).rejects.toMatchObject({ code: 'forbidden' });
  await restoreDefaults();
});

test('срок первого ответа позже срока решения не сохраняется, ошибка называет приоритет', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  // P3: первый ответ 15 рабочих часов, решение через 1 рабочий день: от понедельника 08:00 ответ во вторник 11:00, решение во вторник 08:00.
  await expect(saveSlaSettings(admin, { ...POLICIES, p3: { firstResponseMinutes: 900, resolutionDays: 1, clock: 'business' } })).rejects.toMatchObject({
    code: 'sla_order',
    fields: ['p3'],
  });
  expect((await pools.root.query(`select count(*)::int as n from hdr_sla_policies`)).rows[0].n).toBe(0);
  // Равные сроки допустимы.
  await saveSlaSettings(admin, { ...POLICIES, p1: { firstResponseMinutes: 180, resolutionMinutes: 180, clock: 'business' } });
  expect((await loadSlaConfig(f.aUser.actor)).policies.p1.firstResponseMinutes).toBe(180);
  await expect(saveSlaSettings(staffCtx(f.l1), POLICIES)).rejects.toMatchObject({ code: 'forbidden' });
  await restoreDefaults();
});

test('предпросмотр считает сроки по несохранённым значениям, ничего не пишет и открыт только администратору', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await saveHolidays(admin, { year: 2026, dates: [], special: { '2026-11-29': ['09:00', '17:00'] } });
  const auditBefore = (await pools.root.query(`select count(*)::int as n from hdc_audit_log`)).rows[0].n as number;
  // Создано в субботу 16:30, воскресенье рабочее: P2 с первым ответом 2 часа - воскресенье 10:30.
  const preview = await previewSla(admin, { createdAt: '2026-11-28T16:30', policies: { ...POLICIES, p2: { firstResponseMinutes: 120, resolutionMinutes: 480, clock: 'business' } } });
  expect(preview.timeZone).toBe('Asia/Tashkent');
  expect(preview.priorities.p2).toEqual({ firstResponse: '2026-11-29T05:30:00.000Z', resolution: '2026-11-29T11:30:00.000Z', firstAfterResolution: false });
  expect(preview.priorities.p3.firstAfterResolution).toBe(false);
  const bad = await previewSla(admin, { createdAt: '2026-11-28T16:30', policies: { ...POLICIES, p3: { firstResponseMinutes: 900, resolutionDays: 1, clock: 'business' } } });
  expect(bad.priorities.p3.firstAfterResolution).toBe(true);
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log`)).rows[0].n).toBe(auditBefore);
  expect((await pools.root.query(`select count(*)::int as n from hdr_sla_policies`)).rows[0].n).toBe(0);
  await expect(previewSla(staffCtx(f.l1), { createdAt: '2026-11-28T16:30', policies: POLICIES })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(previewSla(admin, { createdAt: '2026-02-30T16:30', policies: POLICIES })).rejects.toMatchObject({ code: 'invalid_input' });
  await restoreDefaults();
});

test('настройки сроков читаются один раз на транзакцию, новая транзакция видит сохранённое (план HDR1, Г)', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  const hdrReads = (queries: { text: string }[]) => queries.filter((q) => /from "hdr_(sla_policies|sla_category_policies|business_calendars)"/.test(q.text)).length;
  const { result, queries } = await captureQueries(() =>
    withActor(SYSTEM, async (tx) => {
      const first = await readSlaConfig(tx);
      // Изменение копии вызывающим не портит запомненное.
      first.policies.p1.firstResponseMinutes = 1;
      return [first, await readSlaConfig(tx), await readSlaConfig(tx)] as const;
    }),
  );
  // Все три справочника в одном запросе, затем используются копии до конца транзакции.
  expect(hdrReads(queries)).toBe(1);
  for (const name of ['sla_policies', 'sla_category_policies', 'business_calendars'])
    expect(queries.some(q => q.text.includes(`from "hdr_${name}"`))).toBe(true);
  expect(result[1].policies.p1.firstResponseMinutes).toBe(15);
  expect(result[2]).toEqual(result[1]);
  // Сохранённое администратором видит следующая транзакция.
  const policies = { ...result[1].policies, p1: { ...result[1].policies.p1, firstResponseMinutes: 20 } };
  await saveSlaPolicies(staffCtx(f.adminStaff), {
    p1: { firstResponseMinutes: 20, resolutionMinutes: 240, clock: 'business' },
    p2: { firstResponseMinutes: 60, resolutionMinutes: 480, clock: 'business' },
    p3: { firstResponseMinutes: 240, resolutionDays: 2, clock: 'business' },
    p4: { firstResponseMinutes: 480, resolutionDays: 5, clock: 'business' },
  });
  expect((await withActor(SYSTEM, (tx) => readSlaConfig(tx))).policies).toEqual(policies);
  await restoreDefaults();
});

test('сроки категории: порядок проверяется с общим режимом, неполный приоритет назван, предпросмотр берёт сроки категории (план HDR2, 1.1)', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await saveSlaSettings(admin, POLICIES);
  const none = { p1: null, p2: null, p3: null, p4: null };
  // Первый ответ 15 часов при решении за 1 рабочий день: в рабочем времени он позже решения.
  await expect(saveCategorySettings(admin, { category: 'A', ...none, p3: { firstResponseMinutes: 900, resolutionDays: 1 } })).rejects.toMatchObject({ code: 'sla_order', fields: ['p3'] });
  await expect(saveCategorySettings(admin, { category: 'A', ...none, p2: { firstResponseMinutes: 30 } })).rejects.toMatchObject({ code: 'invalid_input', fields: ['p2'] });
  await expect(saveCategorySettings(staffCtx(f.care), { category: 'A', ...none })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await loadSlaConfig(admin.actor)).categories).toEqual({});
  await saveCategorySettings(admin, { category: 'A', ...none, p2: { firstResponseMinutes: 30, resolutionMinutes: 240 } });
  const at = { createdAt: '2026-11-24T10:00', policies: POLICIES };
  const [common, own] = [await previewSla(admin, at), await previewSla(admin, { ...at, category: 'A' })];
  expect(new Date(own.priorities.p2.firstResponse).toISOString()).toBe('2026-11-24T05:30:00.000Z');
  expect(own.priorities.p2).not.toEqual(common.priorities.p2);
  expect(own.priorities.p1).toEqual(common.priorities.p1);
  await expect(previewSla(admin, { ...at, category: 'E' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('негодный срок приоритета: ошибка называет приоритет, чтобы форма отметила поле (план HDR2, 1.1)', async () => {
  const f = await seedTwoOrgs();
  const wrong = { ...POLICIES, p3: { firstResponseMinutes: 60, resolutionDays: 61, clock: 'business' } };
  await expect(saveSlaSettings(staffCtx(f.adminStaff), wrong)).rejects.toMatchObject({ code: 'invalid_input', fields: ['p3'] });
});
