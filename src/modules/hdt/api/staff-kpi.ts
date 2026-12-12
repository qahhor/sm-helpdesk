import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { noProtoKeys } from '@/lib/no-proto';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { type Priority, readSlaConfig } from '@/modules/hdr/api';
import { listStaffDirectory, namesOf, type StaffContext } from '@/modules/hdu/api';
import { auditAsStaff, type Range } from '../core/metrics';
import { calendarFor } from '../core/sla';
import { assigneeKpiTx, firstRespondersTx, staffActivityTx } from '../core/staff-kpi';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { type CsvValue, decimal, parsePeriod, type Period } from '../metrics-util';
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

export type StaffKpiItem = KpiRow & { userId: string; name: string | null; role: string | null };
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

export async function getStaffKpi(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<StaffKpiView> {
  const scope = ctx?.actor?.type === 'staff' ? kpiScopeOf(ctx.actor.staffRole, ctx.isLead === true) : null;
  if (!scope) throw new HdtError('forbidden');
  const data = parseInput(periodInput, input ?? {});
  const config = await withActor(ctx.actor, readSlaConfig);
  const period = parsePeriod(data, now, config.calendar.timeZone);
  if (!period) throw new HdtError('invalid_input');
  const range: Range = { from: period.from, to: period.to, withoutProblems: noProblemsOf(input) };

  const { counters, responders, activity } = await withActor(ctx.actor, async (tx) => ({
    counters: await assigneeKpiTx(tx, range, now),
    responders: await firstRespondersTx(tx, range, FIRST_RESPONSE_ROW_CAP + 1),
    activity: await staffActivityTx(tx, range),
  }));
  const capped = responders.length > FIRST_RESPONSE_ROW_CAP;

  // Кого показать. Справочник сотрудников даёт роль; бывший сотрудник с данными за период виден только тем, кто видит всех.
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
    for (const row of activity) visible.add(row.authorId);
  }

  const counterOf = new Map(counters.map((row) => [row.key, row] as const));
  const activityOf = new Map(activity.map((row) => [row.authorId, row] as const));
  const minutesOf = new Map<string, number[]>();
  for (const row of responders.slice(0, FIRST_RESPONSE_ROW_CAP)) {
    if (!visible.has(row.authorId)) continue;
    const minutes = workingMinutesBetween(row.createdOn, row.firstRespondedOn, calendarFor(config, row.priority as Priority));
    minutesOf.set(row.authorId, [...(minutesOf.get(row.authorId) ?? []), minutes]);
  }

  const ids = [...visible];
  const names = await namesOf(ctx.actor, ids);
  const items = ids.map((userId): StaffKpiItem => {
    const c = counterOf.get(userId);
    const a = activityOf.get(userId);
    return {
      userId,
      name: names.get(userId) ?? null,
      role: roleOf.get(userId) ?? null,
      ...kpiRowOf({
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
      }),
    };
  });
  // Без рейтинга: по имени, без имени в конце.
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
