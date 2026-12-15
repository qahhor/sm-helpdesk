import "server-only";
import * as z from "zod";
import { withActor } from "@/db/with-actor";
import {
  type Priority,
  readSlaConfig,
  type SlaConfig,
} from "@/modules/hdr/api";
import type { StaffContext } from "@/modules/hdu/api";
import type { Counters } from "../../core/metrics";
import { calendarFor } from "../../core/sla";
import { HdtError } from "../../error";
import { parseInput } from "../../input";
import { METRICS_BREAKDOWN_ROLES, REPORT_REVIEW_ROLES } from "../../pref";
import {
  average,
  median,
  parsePeriod,
  percent,
  type Period,
} from "../../metrics-util";
import { workingMinutesBetween } from "../../sla";
import { noProtoKeys } from "@/lib/no-proto";

// Показатели поддержки, модуль hdt, слой api (план M8, задача 9; разбиение по темам: план HDT1, К9). Внешний
// вход прежний: api/metrics.ts. Права проверяются здесь, кеша нет: каждый показ считает заново.
// Общие части показателей: права, разбор периода, доли и время, сводка.

/** Сколько обращений берётся в расчёт времени и линий. Больше: страница говорит "посчитано по первым N". */
export const METRICS_ROW_CAP = 20_000;
/** Строк среза на один шаг "Показать ещё". */
export const BREAKDOWN_PAGE = 50;
export const BREAKDOWN_MAX_PAGES = 40;
/** Низких оценок на странице. */
export const LOW_RATINGS_LIMIT = 200;
export const CSAT_REVIEW_MAX = 2000;
export const METRICS_REPORTS = [
  "orgs",
  "modules",
  "low_ratings",
  "requests",
  "pilot",
] as const;
export type MetricsReport = (typeof METRICS_REPORTS)[number];

const BREAKDOWN_ROLES: readonly string[] = METRICS_BREAKDOWN_ROLES;
const REVIEW_ROLES: readonly string[] = REPORT_REVIEW_ROLES;

export function requireStaff(ctx: StaffContext): void {
  const actor = ctx?.actor as { type?: string } | undefined;
  if (actor?.type !== "staff") throw new HdtError("forbidden");
}

/** Срез по организациям и выгрузка (решение 14): Customer Care, продукт, администратор и руководители линий. */
export function canSeeBreakdown(ctx: StaffContext): boolean {
  return (
    ctx?.actor?.type === "staff" &&
    (BREAKDOWN_ROLES.includes(ctx.actor.staffRole) || ctx.isLead === true)
  );
}

/** Заметку о разборе низкой оценки пишут Customer Care и администратор (решение 14). */
export function canReviewCsat(ctx: StaffContext): boolean {
  return (
    ctx?.actor?.type === "staff" && REVIEW_ROLES.includes(ctx.actor.staffRole)
  );
}

export const periodInput = z.object({
  period: noProtoKeys(z.unknown()).optional(),
  from: noProtoKeys(z.unknown()).optional(),
  to: noProtoKeys(z.unknown()).optional(),
  noProblems: noProtoKeys(z.unknown()).optional(),
  line: noProtoKeys(z.unknown()).optional(),
});
/**
 * Срез поддержки или продаж (EXT1-5, решение 0348): показатели поддержки без обращений продаж, у продаж свои.
 * Не задано: роль продаж видит свои, остальные поддержку.
 */
export const metricsLineOf = (
  ctx: StaffContext,
  input: unknown,
): "support" | "sales" => {
  const value =
    typeof input === "object" && input !== null
      ? (input as { line?: unknown }).line
      : undefined;
  if (value === "sales" || value === "support") return value;
  return ctx.actor.staffRole === "sales" ? "sales" : "support";
};
/** Фильтр "без известных проблем" (FR-KP-13): галочка формы или true. */
export const withoutProblemsOf = (input: unknown): boolean => {
  const value =
    typeof input === "object" && input !== null
      ? (input as { noProblems?: unknown }).noProblems
      : undefined;
  return value === true || value === "on" || value === "1" || value === "true";
};

export type Share = { total: number; ok: number; percent: number | null };
type Timing = {
  count: number;
  averageMinutes: number | null;
  medianMinutes: number | null;
};

export type MetricsOverview = {
  created: number;
  resolved: number;
  closed: number;
  /** Решено или закрыто в периоде, когда бы ни создано: единственное число страницы не по дате создания. */
  finished: number;
  firstResponse: Share;
  resolution: Share;
  firstResponseTime: Timing;
  resolutionTime: Timing;
  csat: { count: number; average: number | null; highPercent: number | null };
};


export async function resolvePeriod(
  ctx: StaffContext,
  input: unknown,
  now: Date,
): Promise<{ period: Period; config: SlaConfig }> {
  const data = parseInput(periodInput, input ?? {});
  const config = await withActor(ctx.actor, readSlaConfig);
  const period = parsePeriod(data, now, config.calendar.timeZone);
  if (!period) throw new HdtError("invalid_input");
  return { period, config };
}

export const share = (ok: number, total: number): Share => ({
  total,
  ok,
  percent: percent(ok, total),
});
export const timing = (minutes: number[]): Timing => ({
  count: minutes.length,
  averageMinutes: average(minutes),
  medianMinutes: median(minutes),
});
export const calendarOf = (config: SlaConfig, priority: string) =>
  calendarFor(config, priority as Priority);

/** Рабочие минуты от создания до решения без пауз "Ждём вашего ответа": так же срок решения считает SLA (FR-SLA-05). */
export const resolutionMinutes = (
  row: {
    createdOn: Date;
    resolvedOn: Date;
    priority: string;
    pausedMinutes: number;
  },
  config: SlaConfig,
): number =>
  Math.max(
    0,
    workingMinutesBetween(
      row.createdOn,
      row.resolvedOn,
      calendarOf(config, row.priority),
    ) - row.pausedMinutes,
  );

export const overviewOf = (
  c: Counters,
  finished: number,
  firstResponseTime: Timing,
  resolutionTime: Timing,
): MetricsOverview => ({
  created: c.created,
  resolved: c.resolved,
  closed: c.closed,
  finished,
  firstResponse: share(c.firstResponseOk, c.firstResponseTotal),
  resolution: share(c.resolutionOk, c.resolutionTotal),
  firstResponseTime,
  resolutionTime,
  csat: {
    count: c.rated,
    average: c.csatAverage,
    highPercent: percent(c.csatHigh, c.rated),
  },
});
