import { afterEach, beforeEach, expect, test } from 'vitest';
import { exportStaffKpiToHrm, getStaffKpi, previewHrmKpi } from '@/modules/hdt/api';
import { hrmSettingsView, hrmWeek, linkStaffHrm, setHrmKpiExport, syncHrmWorkdays, unlinkStaffHrm } from '@/modules/hdu/api';
import { MemoryHrm, setHrmForTests } from '@/modules/hdu/hrm';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// HRM Verifix (план INT1, шаг INT1-6, решение 0436). Verifix подменён заглушкой. Проверяется: привязку ведёт только
// администратор с журналом; ночная сверка заменяет дни периода; рабочие дни видны в показателях сотрудников; выгрузка
// KPI выключена по умолчанию, после включения уходит за прошлый месяц только по привязанным, с записью в журнал.

let f: Fixture;
let hrm: MemoryHrm;
let employeeId: number;
const NOW = new Date('2026-12-01T03:00:00Z');

beforeEach(async () => {
  f = await seedTwoOrgs();
  hrm = new MemoryHrm();
  setHrmForTests(hrm);
  employeeId = 5_000_000 + Math.floor(Math.random() * 1e9);
  // Выгрузка выключена по умолчанию: строки настройки нет.
  await pools.root.query(`delete from hdc_settings where code = 'hrm.kpi_export_enabled'`);
});

afterEach(() => setHrmForTests(null));

const audit = async (action: string, objectId: string) => (await pools.root.query(`select diff from hdc_audit_log where action = $1 and object_id = $2 order by created_on`, [action, objectId])).rows;

test('администратор привязывает и отвязывает сотрудника; повтор и чужой идентификатор запрещены; L1 не может', async () => {
  const admin = staffCtx(f.adminStaff);
  await linkStaffHrm(admin, { userId: f.l1.userId, employeeId });
  expect((await hrmSettingsView(admin)).staff.find((row) => row.userId === f.l1.userId)?.employeeId).toBe(employeeId);
  expect(await audit('hrm.linked', f.l1.userId)).toContainEqual({ diff: { employeeId } });
  await expect(linkStaffHrm(admin, { userId: f.l1.userId, employeeId: employeeId + 1 })).rejects.toMatchObject({ code: 'hrm_taken' });
  await expect(linkStaffHrm(admin, { userId: f.care.userId, employeeId })).rejects.toMatchObject({ code: 'hrm_taken' });
  await expect(linkStaffHrm(staffCtx(f.l1), { userId: f.care.userId, employeeId: employeeId + 2 })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(linkStaffHrm(admin, { userId: f.care.userId, employeeId: 'abc' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(linkStaffHrm(admin, { userId: f.care.userId, employeeId: '1e3' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(unlinkStaffHrm(admin, f.l1.userId, employeeId + 1)).rejects.toMatchObject({ code: 'not_found' });
  await unlinkStaffHrm(admin, f.l1.userId);
  expect(await audit('hrm.unlinked', f.l1.userId)).toContainEqual({ diff: { employeeId } });
  await expect(unlinkStaffHrm(admin, f.l1.userId)).rejects.toMatchObject({ code: 'not_found' });
});

test('сверка заменяет дни периода; рабочие дни видны в показателях; не поддерживаемый метод не стирает дни', async () => {
  await linkStaffHrm(staffCtx(f.adminStaff), { userId: f.l1.userId, employeeId });
  hrm.days.push(
    { employeeId, day: '2026-12-01', atWork: true, plannedMinutes: 480 },
    { employeeId, day: '2026-12-02', atWork: true, plannedMinutes: 480 },
    { employeeId, day: '2026-12-03', atWork: false, plannedMinutes: null },
  );
  expect(await syncHrmWorkdays(NOW)).toMatchObject({ saved: 3, skipped: null });
  const kpi = await getStaffKpi(staffCtx(f.care), { period: 'custom', from: '2026-12-01', to: '2026-12-07' }, new Date('2026-12-08T10:00:00Z'));
  expect(kpi.items.find((item) => item.userId === f.l1.userId)?.workdays).toEqual({ days: 2, minutes: 960 });

  hrm.days.splice(1, 1);
  expect(await syncHrmWorkdays(NOW)).toMatchObject({ saved: 2 });
  const rows = (await pools.root.query(`select day::text, at_work from hdu_staff_workdays where user_id = $1 and day between '2026-12-01' and '2026-12-03' order by day`, [f.l1.userId])).rows;
  expect(rows).toEqual([{ day: '2026-12-01', at_work: true }, { day: '2026-12-03', at_work: false }]);

  hrm.failWith = 'not_supported';
  expect(await syncHrmWorkdays(NOW)).toEqual({ saved: 0, skipped: 'not_supported' });
  expect((await pools.root.query(`select count(*)::int as n from hdu_staff_workdays where user_id = $1 and day between '2026-12-01' and '2026-12-03'`, [f.l1.userId])).rows[0].n).toBe(2);
});

test('выгрузка KPI: выключена по умолчанию; после включения за прошлый месяц по привязанным, в журнале', async () => {
  const admin = staffCtx(f.adminStaff);
  await linkStaffHrm(admin, { userId: f.l1.userId, employeeId });
  expect(await exportStaffKpiToHrm(NOW)).toEqual({ month: null, staff: 0, result: 'disabled' });
  expect(hrm.sent).toEqual([]);

  await setHrmKpiExport(admin, { enabled: true });
  await expect(previewHrmKpi(staffCtx(f.l1), NOW)).rejects.toMatchObject({ code: 'forbidden' });
  const preview = await previewHrmKpi(admin, NOW);
  expect(preview.batch).toMatchObject({ month: '2026-11', fromDay: '2026-11-01', toDay: '2026-11-30' });
  expect(hrm.sent).toEqual([]);
  const result = await exportStaffKpiToHrm(NOW);
  expect(preview.batch.rows).toEqual(expect.arrayContaining(hrm.sent[0]!.rows));
  expect(preview.batch.rows).toHaveLength(hrm.sent[0]!.rows.length);
  expect(result).toMatchObject({ month: '2026-11', result: 'ok' });
  expect(hrm.sent).toHaveLength(1);
  expect(hrm.sent[0]!.month).toBe('2026-11');
  const mine = hrm.sent[0]!.rows.find((row) => row.employeeId === employeeId);
  expect(mine).toMatchObject({ employeeId, assigned: expect.any(Number), replies: expect.any(Number) });
  // Только числа: ни имён, ни почты в выгрузке нет.
  expect(JSON.stringify(hrm.sent[0])).not.toContain('@');
  const exported = (await pools.root.query(`select diff from hdc_audit_log where action = 'hrm.kpi_exported' order by created_on desc limit 1`)).rows[0];
  expect(exported.diff).toMatchObject({ month: '2026-11' });
  await setHrmKpiExport(admin, { enabled: false });
});

test('неделя Verifix доступна администратору, отличает пропуски и не показывает прошлую привязку', async () => {
  const admin = staffCtx(f.adminStaff);
  const userId = f.l1.userId;
  await linkStaffHrm(admin, { userId, employeeId });
  const now = new Date();
  const day = (i: number) => new Date(now.getTime() + i * 86400000).toISOString().slice(0, 10);
  hrm.days.push(
    { employeeId, day: day(0), atWork: true, plannedMinutes: 450 },
    { employeeId, day: day(2), atWork: false, plannedMinutes: null },
    { employeeId, day: day(6), atWork: true, plannedMinutes: null },
    { employeeId, day: day(7), atWork: true, plannedMinutes: 60 },
  );
  await syncHrmWorkdays(now);
  await expect(hrmWeek(staffCtx(f.l1), day(0))).rejects.toMatchObject({ code: 'forbidden' });
  await expect(hrmWeek(admin, '2026-02-30')).rejects.toMatchObject({ code: 'invalid_input' });
  const rows = async () => (await hrmWeek(admin, day(0))).filter((r) => r.userId === userId);
  expect(await rows()).toMatchObject(hrm.days.slice(0, 3));
  await unlinkStaffHrm(admin, userId);
  await linkStaffHrm(admin, { userId, employeeId: employeeId + 1 });
  expect(await rows()).toEqual([]);
});
