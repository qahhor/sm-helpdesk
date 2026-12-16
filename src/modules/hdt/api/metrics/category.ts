import 'server-only';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { orgFactsTx } from '@/modules/hdu/api/automation';
import { breakdownTx, type Range } from '../../core/metrics';
import { HdtError } from '../../error';
import { parseInput } from '../../input';
import { percent, type Period } from '../../metrics-util';
import { canSeeBreakdown, metricsLineOf, periodInput, resolvePeriod } from './shared';

// Соблюдение SLA по категориям клиентов (план ST1, Б5; решение 0570). Стратегия Smartup 2026 меряет один показатель
// "соблюдение SLA больше 95%": здесь это доля сроков первого ответа и решения, выполненных вовремя, среди сроков с
// итогом, по категориям A-D. Счёт по организациям, категория из карточки организации. Видят те, кому открыт срез по
// организациям.

export const CLIENT_CATEGORIES = ['A', 'B', 'C', 'D'] as const;
export type ClientCategory = (typeof CLIENT_CATEGORIES)[number];
/** Организаций в расчёте: столько же, сколько в списке "нужно внимание". */
const SLA_CATEGORY_ORG_CAP = 5000;

export type SlaPart = { ok: number; total: number };
export type SlaCategoryRow = {
  /** null: организации без категории (строка только если они есть). */
  category: ClientCategory | null;
  created: number;
  firstResponse: SlaPart;
  resolution: SlaPart;
  decided: number;
  ok: number;
  percent: number | null;
};
export type SlaByCategory = { period: Period; items: SlaCategoryRow[]; total: SlaCategoryRow; capped: boolean };

const empty = (category: ClientCategory | null): SlaCategoryRow => ({
  category,
  created: 0,
  firstResponse: { ok: 0, total: 0 },
  resolution: { ok: 0, total: 0 },
  decided: 0,
  ok: 0,
  percent: null,
});

/** Строки по категориям A-D (всегда все четыре), без категории (если есть) и общая строка за диапазон. */
export async function slaCategoryItems(ctx: StaffContext, range: Range, now: Date): Promise<{ items: SlaCategoryRow[]; total: SlaCategoryRow; capped: boolean }> {
  const { rows, orgs } = await withActor(ctx.actor, async (tx) => {
    const found = await breakdownTx(tx, range, 'org', now, { limit: SLA_CATEGORY_ORG_CAP, offset: 0 });
    return { rows: found, orgs: await orgFactsTx(tx, found.flatMap((row) => (row.key ? [row.key] : []))) };
  });
  const byCategory = new Map<ClientCategory | null, SlaCategoryRow>(CLIENT_CATEGORIES.map((c) => [c, empty(c)]));
  const total = empty(null);
  for (const row of rows) {
    const category = (row.key ? orgs.get(row.key)?.category : null) ?? null;
    const target = byCategory.get(category) ?? byCategory.set(category, empty(category)).get(category)!;
    for (const into of [target, total]) {
      into.created += row.created;
      into.firstResponse.ok += row.firstResponseOk;
      into.firstResponse.total += row.firstResponseTotal;
      into.resolution.ok += row.resolutionOk;
      into.resolution.total += row.resolutionTotal;
    }
  }
  const finish = (row: SlaCategoryRow): SlaCategoryRow => {
    const decided = row.firstResponse.total + row.resolution.total;
    const ok = row.firstResponse.ok + row.resolution.ok;
    return { ...row, decided, ok, percent: percent(ok, decided) };
  };
  return {
    items: [...CLIENT_CATEGORIES, null].flatMap((c) => (byCategory.has(c) ? [finish(byCategory.get(c)!)] : [])),
    total: finish(total),
    capped: rows.length >= SLA_CATEGORY_ORG_CAP,
  };
}

/** Соблюдение SLA по категориям за период страницы показателей. */
export async function slaByCategory(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<SlaByCategory> {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const data = parseInput(periodInput, input ?? {});
  const { period } = await resolvePeriod(ctx, data, now);
  const found = await slaCategoryItems(ctx, { from: period.from, to: period.to, line: metricsLineOf(ctx, data) }, now);
  return { period, ...found };
}
