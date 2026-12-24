import 'server-only';
import * as z from 'zod';
import { type Actor, withActor } from '@/db/with-actor';
import { noProtoKeys } from '@/lib/no-proto';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { type Priority, readSlaConfig, type SlaConfig } from '@/modules/hdr/api';
import { type HrmKpiRow, hrmKpiExportTargets, hrmSettingsView, listStaffDirectory, namesOf, sendHrmKpi, type StaffContext, staffWorkdays } from '@/modules/hdu/api';
import { auditAsStaff, type Range } from '../core/metrics';
import { calendarFor } from '../core/sla';
import { sampled } from '../staff-kpi-util';
import { metricsLineOf } from './metrics/shared';
import { assigneeKpiTx, handoffTimesTx, firstRespondersTx, staffActivityTx } from '../core/staff-kpi';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { type CsvValue, decimal, localDay, parsePeriod, type Period } from '../metrics-util';
import { workingMinutesBetween } from '../sla';
import { type KpiRow, kpiRowOf, type KpiScope, kpiScopeOf } from '../staff-kpi-util';

// Модуль hdt, слой api: показатели сотрудников (план INT1, шаг INT1-1, решение 0431). Сотрудник из проверенной сессии,
// вход по схеме, права здесь: сотрудник линии видит себя, руководитель линии свою линию, Customer Care и администратор
// всех, продукт и AI-сотрудник ничего. Без рейтинга: строки по алфавиту. Кеша нет.

export { KPI_MIN_SAMPLE, type KpiRow, type KpiScope } from '../staff-kpi-util';

/** Сколько обращений берётся в расчёт времени первого ответа (как METRICS_ROW_CAP сводки). */
const FIRST_RESPONSE_ROW_CAP = 20_000;
/** Код отчёта выгрузки показателей сотрудников. */
export const STAFF_KPI_REPORT = 'staff';

const periodInput = z.object({
  period: noProtoKeys(z.unknown()).optional(),
  from: noProtoKeys(z.unknown()).optional(),
  to: noProtoKeys(z.unknown()).optional(),
  noProblems: noProtoKeys(z.unknown()).optional(),
});

export type StaffKpiItem = KpiRow & { handoff: KpiRow['firstResponse']; userId: string; name: string | null; role: string | null; workdays: { days: number; minutes: number } | null };
export type StaffKpiView = { period: Period; scope: KpiScope; timeZone: string; items: StaffKpiItem[]; capped: boolean };

/** Видит ли сотрудник подраздел "Сотрудники". */
export function canSeeStaffKpi(ctx: StaffContext): boolean {
  return ctx?.actor?.type === 'staff' && kpiScopeOf(ctx.actor.staffRole, ctx.isLead === true) !== null;
}

/** Выгружает ли сотрудник показатели всех: только Customer Care и администратор. */
export function canExportStaffKpi(ctx: StaffContext): boolean {
  return ctx?.actor?.type === 'staff' && kpiScopeOf(ctx.actor.staffRole, ctx.isLead === true) === 'all';
}

const noProblemsOf = (input: unknown): boolean => {
  const value = typeof input === 'object' && input !== null ? (input as { noProblems?: unknown }).noProblems : undefined;
  return value === true || value === 'on' || value === '1' || value === 'true';
};

type KpiData = {
  counters: Awaited<ReturnType<typeof assigneeKpiTx>>;
  responders: Awaited<ReturnType<typeof firstRespondersTx>>;
  activity: Awaited<ReturnType<typeof staffActivityTx>>;
};

/** Сырые данные показателей периода одной транзакцией актора (сотрудник для страницы, система для выгрузки). */
async function kpiData(actor: Actor, range: Range, now: Date): Promise<KpiData> {
  return withActor(actor, async (tx) => ({
    counters: await assigneeKpiTx(tx, range, now),
    responders: await firstRespondersTx(tx, range, FIRST_RESPONSE_ROW_CAP + 1),
    activity: await staffActivityTx(tx, range),
  }));
}

/** Строка показателей каждого сотрудника из набора: одни и те же определения для страницы, CSV и выгрузки в Verifix. */
function kpiRowsOf(data: KpiData, config: SlaConfig, visible: ReadonlySet<string>): (userId: string) => KpiRow {
  const counterOf = new Map(data.counters.map((row) => [row.key, row] as const));
  const activityOf = new Map(data.activity.map((row) => [row.authorId, row] as const));
  const minutesOf = new Map<string, number[]>();
  for (const row of data.responders.slice(0, FIRST_RESPONSE_ROW_CAP)) {
    if (!visible.has(row.authorId)) continue;
    const minutes = workingMinutesBetween(row.createdOn, row.firstRespondedOn, calendarFor(config, row.priority as Priority));
    minutesOf.set(row.authorId, [...(minutesOf.get(row.authorId) ?? []), minutes]);
  }
  return (userId) => {
    const c = counterOf.get(userId);
    const a = activityOf.get(userId);
    return kpiRowOf({
      created: c?.created ?? 0,
      resolved: c?.resolved ?? 0,
      firstResponseTotal: c?.firstResponseTotal ?? 0,
      firstResponseOk: c?.firstResponseOk ?? 0,
      resolutionTotal: c?.resolutionTotal ?? 0,
      resolutionOk: c?.resolutionOk ?? 0,
      rated: c?.rated ?? 0,
      csatAverage: c?.csatAverage ?? null,
      csatHigh: c?.csatHigh ?? 0,
      reopened: c?.reopened ?? 0,
      replies: a?.replies ?? 0,
      notes: a?.notes ?? 0,
      firstResponseMinutes: minutesOf.get(userId) ?? [],
    });
  };
}

export async function getStaffKpi(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<StaffKpiView> {
  const scope = ctx?.actor?.type === 'staff' ? kpiScopeOf(ctx.actor.staffRole, ctx.isLead === true) : null;
  if (!scope) throw new HdtError('forbidden');
  const data = parseInput(periodInput, input ?? {});
  const config = await withActor(ctx.actor, readSlaConfig);
  const period = parsePeriod(data, now, config.calendar.timeZone);
  if (!period) throw new HdtError('invalid_input');
  const range: Range = { from: period.from, to: period.to, line: metricsLineOf(ctx, input), withoutProblems: noProblemsOf(input) };

  const raw = await kpiData(ctx.actor, range, now);
  const delays = await withActor(ctx.actor, (tx) => handoffTimesTx(tx, range));
  const handoffs = new Map(delays.map((row) => [row.author_id, { count: row.n, medianMinutes: sampled(row.minutes, row.n) }]));
  const { counters, responders, activity } = raw;
  const capped = responders.length > FIRST_RESPONSE_ROW_CAP;

  const directory = await listStaffDirectory(ctx, { writersOnly: true });
  const roleOf = new Map(directory.map((member) => [member.userId, member.role] as const));
  const self = ctx.actor.userId;
  const visible = new Set<string>();
  if (scope === 'self') visible.add(self);
  else if (scope === 'line') {
    for (const member of directory) if (member.role === ctx.actor.staffRole) visible.add(member.userId);
    visible.add(self);
  } else {
    for (const member of directory) visible.add(member.userId);
    for (const row of counters) visible.add(row.key);
    for (const row of responders) visible.add(row.authorId);
    for (const id of handoffs.keys()) visible.add(id);
    for (const row of activity) visible.add(row.authorId);
  }
  const rowOf = kpiRowsOf(raw, config, visible);
  // Рабочие дни по графику Verifix (план INT1-6, решение 0436): только если сверка что-то записала.
  const workdays = await staffWorkdays(ctx, period.fromDay, period.toDay);

  const ids = [...visible];
  const names = await namesOf(ctx.actor, ids);
  const items = ids.map((userId): StaffKpiItem => ({ userId, handoff: handoffs.get(userId) ?? { count: 0, medianMinutes: null }, name: names.get(userId) ?? null, role: roleOf.get(userId) ?? null, workdays: workdays.get(userId) ?? null, ...rowOf(userId) }));
  items.sort((x, y) => (x.name ?? '￿').localeCompare(y.name ?? '￿', 'ru') || x.userId.localeCompare(y.userId));
  return { period, scope, timeZone: config.calendar.timeZone, items, capped };
}

export const STAFF_KPI_COLUMNS = [
  'staff',
  'staffRole',
  'assigned',
  'resolved',
  'firstResponseCount',
  'firstResponseMedianMinutes',
  'firstResponsePercent',
  'resolutionPercent',
  'csatCount',
  'csatAverage',
  'reopened',
  'reopenedPercent',
  'replies',
  'notes',
] as const;

export type StaffKpiExport = { report: typeof STAFF_KPI_REPORT; period: Period; columns: readonly string[]; rows: CsvValue[][]; truncated: false };

/**
 * Выгрузка показателей сотрудников в CSV: только те, кто видит всех (Customer Care и администратор). Общий с другими
 * выгрузками предел частоты на сотрудника и запись в журнал аудита.
 */
export async function exportStaffKpi(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<StaffKpiExport> {
  if (!canExportStaffKpi(ctx)) throw new HdtError('forbidden');
  const view = await getStaffKpi(ctx, input, now);
  const limit = await consumeRateLimit(rateKey('metrics-export:user', ctx.actor.userId), RATE_RULES.metricsExportPerUser, now);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const rows: CsvValue[][] = view.items.map((item) => [
    item.name ?? '',
    item.role ?? '',
    item.assigned,
    item.resolved,
    item.firstResponse.count,
    decimal(item.firstResponse.medianMinutes),
    decimal(item.firstResponseSla.percent),
    decimal(item.resolutionSla.percent),
    item.csat.count,
    decimal(item.csat.average),
    item.reopened.count,
    decimal(item.reopened.percent),
    item.replies,
    item.notes,
  ]);
  await auditAsStaff(ctx.actor, { action: 'metrics.exported', objectType: 'metrics', diff: { report: STAFF_KPI_REPORT, from: view.period.fromDay, to: view.period.toDay, rows: rows.length, truncated: false } });
  return { report: STAFF_KPI_REPORT, period: view.period, columns: STAFF_KPI_COLUMNS, rows, truncated: false };
}

/** Месяц 'ГГГГ-ММ' перед месяцем даты now в поясе календаря. */
export function previousMonth(now: Date, timeZone: string): string {
  const [y, m] = localDay(now, timeZone).split('-').map(Number) as [number, number];
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Ежемесячная выгрузка показателей в Verifix (задача hrm.kpi_export, план INT1-6, решение 0436): за прошлый месяц те же
 * числа, что в подразделе "Сотрудники", только привязанным сотрудникам. Выключена настройкой или Verifix не подключён:
 * ничего не считает и не отправляет. Отправка пишется в журнал аудита.
 */
export async function exportStaffKpiToHrm(now: Date = new Date()): Promise<{ month: string | null; staff: number; result: string }> {
  const targets = await hrmKpiExportTargets();
  if (!targets.enabled) return { month: null, staff: 0, result: 'disabled' };
  const { month, rows } = await hrmBatch({ type: 'system', job: 'hrm.kpi_export' }, targets.links, now);
  if (!rows.length) return { month, staff: 0, result: 'empty' };
  return { month, staff: rows.length, result: await sendHrmKpi(month, rows) };
}

/** Проверка прошлой выгрузочной выборки из текущих привязок. Только администратор, без записи и вызова HRM. */
export async function previewHrmKpi(ctx: StaffContext, now: Date = new Date()) {
  const view = await hrmSettingsView(ctx);
  const links = view.staff.flatMap(({ userId, employeeId }) => employeeId === null ? [] : [{ userId, employeeId }]);
  return { view, batch: await hrmBatch(ctx.actor, links, now) };
}

async function hrmBatch(actor: Actor, links: { userId: string; employeeId: number }[], now: Date) {
  const config = await withActor(actor, readSlaConfig);
  const month = previousMonth(now, config.calendar.timeZone);
  const [year, monthNo] = month.split('-').map(Number) as [number, number];
  const lastDay = new Date(Date.UTC(year, monthNo, 0)).getUTCDate();
  const period = parsePeriod({ period: 'custom', from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }, now, config.calendar.timeZone);
  const dates = { month, fromDay: month + '-01', toDay: month + '-' + lastDay };
  if (!period || !links.length) return { ...dates, rows: [] as HrmKpiRow[], capped: false };
  const raw = await kpiData(actor, { from: period.from, to: period.to }, now);
  const rowOf = kpiRowsOf(raw, config, new Set(links.map((link) => link.userId)));
  const rows = links.map((link): HrmKpiRow => {
    const r = rowOf(link.userId);
    return {
      employeeId: link.employeeId,
      assigned: r.assigned,
      resolved: r.resolved,
      firstResponseCount: r.firstResponse.count,
      firstResponseMedianMinutes: r.firstResponse.medianMinutes,
      firstResponsePercent: r.firstResponseSla.percent,
      resolutionPercent: r.resolutionSla.percent,
      csatCount: r.csat.count,
      csatAverage: r.csat.average,
      reopened: r.reopened.count,
      replies: r.replies,
      notes: r.notes,
    };
  });
  return { ...dates, rows, capped: raw.responders.length > FIRST_RESPONSE_ROW_CAP };
}
