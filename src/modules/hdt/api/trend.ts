import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { noProtoKeys } from '@/lib/no-proto';
import { readSlaConfig } from '@/modules/hdr/api';
import type { StaffContext } from '@/modules/hdu/api';
import type { Range } from '../core/metrics';
import { heatmapTx, trendBucketsTx, trendCreatedTx, trendOpenTx, trendResolvedTx, type TrendUnit } from '../core/trend';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { parsePeriod, type Period } from '../metrics-util';

// Модуль hdt, слой api: "Показатели / Динамика" (план INT1, шаг INT1-4, решение 0435). Видят все сотрудники, как
// сводку показателей (решение 14 плана M8): обезличенные числа по дням или неделям и по часам, без имён и организаций.
// Период тот же, что у сводки (до 366 дней): до 31 дня корзины по дням, дальше по неделям. Запросы за период, без кеша.

/** До скольких дней периода корзины по дням; дальше по неделям. */
export const TREND_DAILY_MAX_DAYS = 31;

const periodInput = z.object({
  period: noProtoKeys(z.unknown()).optional(),
  from: noProtoKeys(z.unknown()).optional(),
  to: noProtoKeys(z.unknown()).optional(),
  noProblems: noProtoKeys(z.unknown()).optional(),
});

export type TrendPoint = {
  /** Начало корзины 'ГГГГ-ММ-ДД' (неделя с понедельника). */
  bucket: string;
  created: number;
  /** Решено в корзине, когда бы ни было создано. */
  resolved: number;
  /** Открыто на конец корзины. */
  open: number;
  firstResponsePercent: number | null;
  resolutionPercent: number | null;
  rated: number;
  csatAverage: number | null;
};

export type MetricsTrend = {
  period: Period;
  unit: TrendUnit;
  timeZone: string;
  points: TrendPoint[];
  /** Создано по дню недели (0 понедельник ... 6 воскресенье) и часу 0-23. */
  heatmap: number[][];
  heatmapMax: number;
};

const percentOf = (ok: number, total: number): number | null => (total > 0 ? Math.round((ok / total) * 1000) / 10 : null);
const noProblemsOf = (input: unknown): boolean => {
  const value = typeof input === 'object' && input !== null ? (input as { noProblems?: unknown }).noProblems : undefined;
  return value === true || value === 'on' || value === '1' || value === 'true';
};

export async function getMetricsTrend(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<MetricsTrend> {
  if (ctx?.actor?.type !== 'staff') throw new HdtError('forbidden');
  const data = parseInput(periodInput, input ?? {});
  const config = await withActor(ctx.actor, readSlaConfig);
  const timeZone = config.calendar.timeZone;
  const period = parsePeriod(data, now, timeZone);
  if (!period) throw new HdtError('invalid_input');
  const range: Range = { from: period.from, to: period.to, withoutProblems: noProblemsOf(input) };
  const days = Math.round((period.to.getTime() - period.from.getTime()) / 86_400_000);
  const unit: TrendUnit = days <= TREND_DAILY_MAX_DAYS ? 'day' : 'week';

  const { buckets, created, resolved, open, cells } = await withActor(ctx.actor, async (tx) => ({
    buckets: await trendBucketsTx(tx, range, unit, timeZone),
    created: await trendCreatedTx(tx, range, unit, timeZone, now),
    resolved: await trendResolvedTx(tx, range, unit, timeZone),
    open: await trendOpenTx(tx, range, unit, timeZone),
    cells: await heatmapTx(tx, range, timeZone),
  }));
  const createdOf = new Map(created.map((row) => [row.bucket, row] as const));
  const resolvedOf = new Map(resolved.map((row) => [row.bucket, row.resolved] as const));
  const openOf = new Map(open.map((row) => [row.bucket, row.open] as const));
  const points = buckets.map((bucket): TrendPoint => {
    const c = createdOf.get(bucket);
    return {
      bucket,
      created: c?.created ?? 0,
      resolved: resolvedOf.get(bucket) ?? 0,
      open: openOf.get(bucket) ?? 0,
      firstResponsePercent: c ? percentOf(c.firstResponseOk, c.firstResponseTotal) : null,
      resolutionPercent: c ? percentOf(c.resolutionOk, c.resolutionTotal) : null,
      rated: c?.rated ?? 0,
      csatAverage: c?.csatAverage === null || c?.csatAverage === undefined ? null : Math.round(c.csatAverage * 100) / 100,
    };
  });
  const heatmap = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const cell of cells) if (cell.weekday >= 1 && cell.weekday <= 7 && cell.hour >= 0 && cell.hour <= 23) heatmap[cell.weekday - 1]![cell.hour] = cell.created;
  return { period, unit, timeZone, points, heatmap, heatmapMax: Math.max(0, ...heatmap.flat()) };
}
