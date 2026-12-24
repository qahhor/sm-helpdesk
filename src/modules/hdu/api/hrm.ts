import 'server-only';
import * as z from 'zod';
import { type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { readSetting, writeAudit, writeSettingTx } from '@/modules/hdc/api';
import { dropOldWorkdaysTx, linkStaffHrmTx, readHrmWeekTx, replaceWorkdaysTx, type StaffHrmLink, staffHrmLinksTx, staffOfEmployeeTx, unlinkStaffHrmTx, workdaysOfTx } from '../core/hrm';
import { HduError } from '../error';
import { mapUniqueViolation } from '../util';
import { getHrm } from '../hrm';
import { type HrmFailure, type HrmKpiRow, HrmUnavailableError } from '../hrm/types';
import { parseInput, uuidInput } from '../input';
import { listStaff } from './staff-manage';
import { requireStaffRole, type StaffContext } from './session';

// Модуль hdu, слой api: HRM Verifix (план INT1, шаг INT1-6, решения 0430, 0436). Экран "Настройки > Verifix" только
// администратору: привязка сотрудников, проверка подключения, выключатель выгрузки KPI (по умолчанию выключен, запись
// настройки в журнал). Ночная сверка дней и ежемесячная выгрузка идут от имени системы. Причина отсутствия не читается.

/** Код настройки: выгрузка KPI в Verifix включена. Нет строки: выключена. */
export const HRM_KPI_EXPORT_SETTING = 'hrm.kpi_export_enabled';
/** Сверка дней: на 7 дней назад и 30 вперёд. Дни старше 400 дней удаляются. */
export const HRM_SYNC_BACK_DAYS = 7;
export const HRM_SYNC_AHEAD_DAYS = 30;
const HRM_KEEP_DAYS = 400;
const DAY_MS = 86_400_000;

const requireAdmin = (ctx: StaffContext): void => void requireStaffRole(ctx, ['admin']);

export type HrmStaffRow = { userId: string; name: string; email: string; role: string; employeeId: number | null };
export type HrmSettingsView = { enabled: boolean; kpiExportEnabled: boolean; staff: HrmStaffRow[] };

export async function hrmSettingsView(ctx: StaffContext): Promise<HrmSettingsView> {
  requireAdmin(ctx);
  const [rows, links, flag] = await Promise.all([listStaff(ctx), withActor(ctx.actor, staffHrmLinksTx), readSetting(HRM_KPI_EXPORT_SETTING)]);
  const employeeOf = new Map(links.map((link) => [link.userId, link.employeeId] as const));
  return {
    enabled: getHrm().enabled,
    kpiExportEnabled: flag === true,
    staff: rows.map((row) => ({ userId: row.userId, name: row.name, email: row.email, role: row.role, employeeId: employeeOf.get(row.userId) ?? null })),
  };
}

/** Неделя для администратора. Сохранённые дни, без обращения к Verifix. */
export async function hrmWeek(ctx: StaffContext, input: string) {
  requireAdmin(ctx);
  const from = parseInput(z.iso.date(), input);
  const to = new Date(Date.parse(from) + 6 * DAY_MS).toISOString().slice(0, 10);
  return withActor(ctx.actor, (tx) => readHrmWeekTx(tx, from, to));
}

const employeeIdInput = z.union([z.number(), z.string().regex(/^[0-9]{1,15}$/)]).pipe(z.coerce.number<string | number>().int().positive().max(Number.MAX_SAFE_INTEGER));
const linkInput = z.object({ userId: uuidInput, employeeId: employeeIdInput });

/** Привязка сотрудника портала к сотруднику Verifix. Уже привязан (он или сотрудник Verifix): hrm_taken. */
export async function linkStaffHrm(ctx: StaffContext, input: unknown): Promise<void> {
  requireAdmin(ctx);
  const data = parseInput(linkInput, input);
  const staff = await listStaff(ctx);
  if (!staff.some((row) => row.userId === data.userId)) throw new HduError('not_found');
  // Параллельная привязка: уникальный индекс hdu_staff_hrm_u1 даёт hrm_taken (план HDU1, К3).
  await mapUniqueViolation(() => withActor(ctx.actor, async (tx) => {
    const links = await staffHrmLinksTx(tx);
    if (links.some((link) => link.userId === data.userId) || (await staffOfEmployeeTx(tx, data.employeeId))) throw new HduError('hrm_taken');
    await linkStaffHrmTx(tx, { userId: data.userId, employeeId: data.employeeId, linkedBy: ctx.actor.userId });
  }), 'hrm_taken');
}

export async function unlinkStaffHrm(ctx: StaffContext, userIdInput: unknown, expectedId?: unknown): Promise<void> {
  requireAdmin(ctx);
  const userId = parseInput(uuidInput, userIdInput);
  const expected = parseInput(employeeIdInput.optional(), expectedId);
  if (!(await withActor(ctx.actor, (tx) => unlinkStaffHrmTx(tx, userId, expected)))) throw new HduError('not_found');
}

/** Выключатель выгрузки KPI в Verifix; запись в журнал как у любой настройки (settings.changed). */
export async function setHrmKpiExport(ctx: StaffContext, input: unknown): Promise<void> {
  requireAdmin(ctx);
  const { enabled } = parseInput(z.object({ enabled: z.boolean() }), input);
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, HRM_KPI_EXPORT_SETTING, enabled));
}

/** Проверка подключения к Verifix: 'ok' или код сбоя. */
export async function checkHrmConnection(ctx: StaffContext): Promise<'ok' | HrmFailure> {
  requireAdmin(ctx);
  try {
    await getHrm().check();
    return 'ok';
  } catch (error) {
    if (error instanceof HrmUnavailableError) return error.code;
    throw error;
  }
}

/** Рабочие дни сотрудников за период для показателей: только сотрудникам. */
export async function staffWorkdays(ctx: StaffContext, fromDay: string, toDay: string): Promise<Map<string, { days: number; minutes: number }>> {
  if (ctx?.actor?.type !== 'staff') throw new HduError('forbidden');
  return withActor(ctx.actor, (tx) => workdaysOfTx(tx, fromDay, toDay));
}

const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/**
 * Ночная сверка дней (задача hrm.sync): все привязанные сотрудники, 7 дней назад и 30 вперёд. Verifix не подключён
 * или метод дней ещё не известен: ничего не делает (сбой в журнал процесса).
 */
export async function syncHrmWorkdays(now: Date = new Date()): Promise<{ saved: number; skipped: HrmFailure | null }> {
  const hrm = getHrm();
  if (!hrm.enabled) return { saved: 0, skipped: 'not_connected' };
  const actor: SystemActor = { type: 'system', job: 'hrm.sync' };
  const links = await withActor(actor, staffHrmLinksTx);
  const fromDay = dayOf(new Date(now.getTime() - HRM_SYNC_BACK_DAYS * DAY_MS));
  const toDay = dayOf(new Date(now.getTime() + HRM_SYNC_AHEAD_DAYS * DAY_MS));
  try {
    const days = links.length > 0 ? await hrm.workdays(links.map((link) => link.employeeId), fromDay, toDay) : [];
    const saved = await withActor(actor, async (tx) => {
      const count = await replaceWorkdaysTx(tx, links, days, fromDay, toDay, now);
      await dropOldWorkdaysTx(tx, dayOf(new Date(now.getTime() - HRM_KEEP_DAYS * DAY_MS)));
      return count;
    });
    logEvent('info', 'hrm.synced', { staff: links.length, saved });
    return { saved, skipped: null };
  } catch (error) {
    if (!(error instanceof HrmUnavailableError)) throw error;
    logEvent('warn', 'hrm.sync_skipped', { code: error.code });
    return { saved: 0, skipped: error.code };
  }
}

/** Для ежемесячной выгрузки KPI (модуль hdt): включена ли она и кто привязан. */
export async function hrmKpiExportTargets(): Promise<{ enabled: boolean; links: StaffHrmLink[] }> {
  if (!getHrm().enabled || (await readSetting(HRM_KPI_EXPORT_SETTING)) !== true) return { enabled: false, links: [] };
  return { enabled: true, links: await withActor({ type: 'system', job: 'hrm.kpi_export' }, staffHrmLinksTx) };
}

/** Отправка показателей месяца в Verifix и запись в журнал аудита. Сбой Verifix: код, журнал не пишется. */
export async function sendHrmKpi(month: string, rows: readonly HrmKpiRow[]): Promise<'ok' | HrmFailure> {
  try {
    await getHrm().sendKpi(month, rows);
  } catch (error) {
    if (!(error instanceof HrmUnavailableError)) throw error;
    logEvent('warn', 'hrm.kpi_export_failed', { code: error.code });
    return error.code;
  }
  await withActor({ type: 'system', job: 'hrm.kpi_export' }, (tx) => writeAudit(tx, { action: 'hrm.kpi_exported', objectType: 'setting', objectId: HRM_KPI_EXPORT_SETTING, diff: { month, staff: rows.length } }));
  return 'ok';
}
