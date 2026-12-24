import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { listActiveModules, moduleCodesTx } from '@/modules/hdr/api';
import { namesOf, type StaffContext } from '@/modules/hdu/api';
import { orgFactsTx } from '@/modules/hdu/api/automation';
import { breakdownTx, type Range } from '../../core/metrics';
import { pickupCountsTx } from '../../core/pickup';
import { HdtError } from '../../error';
import { parseInput } from '../../input';
import { percent, type Period } from '../../metrics-util';
import {
  BREAKDOWN_MAX_PAGES,
  BREAKDOWN_PAGE,
  canSeeBreakdown,
  metricsLineOf,
  periodInput,
  resolvePeriod,
} from './shared';

// Показатели поддержки, модуль hdt, слой api (план M8, задача 9; разбиение по темам: план HDT1, К9). Внешний
// вход прежний: api/metrics.ts. Права проверяются здесь, кеша нет: каждый показ считает заново.
// Срезы по организациям и модулям, нарушения сроков по линиям и исполнителям, отчёт организации по срокам.

export type BreakdownItem = {
  key: string | null;
  name: string | null;
  created: number;
  resolved: number;
  firstResponsePercent: number | null;
  resolutionPercent: number | null;
  csatCount: number;
  csatAverage: number | null;
};
export type Breakdown = {
  period: Period;
  items: BreakdownItem[];
  hasMore: boolean;
  pages: number;
};

const breakdownInput = periodInput.extend({
  by: z.enum(['org', 'module']),
  pages: z.coerce.number().int().min(1).max(BREAKDOWN_MAX_PAGES).optional(),
  locale: z.string().max(10).optional(),
});

export async function breakdownItems(
  ctx: StaffContext,
  range: Range,
  by: 'org' | 'module',
  now: Date,
  limit: number,
  locale: string,
): Promise<{ items: BreakdownItem[]; hasMore: boolean }> {
  const { rows, orgs, codes } = await withActor(ctx.actor, async (tx) => {
    const found = await breakdownTx(tx, range, by, now, {
      limit: limit + 1,
      offset: 0,
    });
    const keys = found
      .slice(0, limit)
      .flatMap((row) => (row.key ? [row.key] : []));
    return {
      rows: found,
      orgs: by === 'org' ? await orgFactsTx(tx, keys) : null,
      codes: by === 'module' ? await moduleCodesTx(tx, keys) : null,
    };
  });
  // Название модуля на языке страницы; отключённый модуль показывается кодом.
  const modules =
    by === 'module'
      ? new Map(
          (await listActiveModules(ctx.actor, locale)).map((m) => [
            m.moduleId,
            m.name,
          ]),
        )
      : null;
  const nameOf = (key: string | null) =>
    key === null
      ? null
      : by === 'org'
        ? (orgs?.get(key)?.name ?? null)
        : (modules?.get(key) ?? codes?.get(key) ?? null);
  return {
    items: rows.slice(0, limit).map((row) => ({
      key: row.key,
      name: nameOf(row.key),
      created: row.created,
      resolved: row.resolved,
      firstResponsePercent: percent(
        row.firstResponseOk,
        row.firstResponseTotal,
      ),
      resolutionPercent: percent(row.resolutionOk, row.resolutionTotal),
      csatCount: row.rated,
      csatAverage: row.csatAverage,
    })),
    hasMore: rows.length > limit,
  };
}

/** Срез по организациям или модулям (FR-MET-04): первые 50 строк по числу обращений, "Показать ещё" добавляет по 50. */
export async function getMetricsBreakdown(
  ctx: StaffContext,
  input: unknown,
  now: Date = new Date(),
): Promise<Breakdown> {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const data = parseInput(breakdownInput, input ?? {});
  const { period } = await resolvePeriod(ctx, data, now);
  const pages = data.pages ?? 1;
  const found = await breakdownItems(
    ctx,
    { from: period.from, to: period.to, line: metricsLineOf(ctx, data) },
    data.by,
    now,
    pages * BREAKDOWN_PAGE,
    data.locale ?? 'ru',
  );
  return { period, pages, ...found };
}

// --- Срез нарушений сроков по линиям и исполнителям (аудит удобства, С11; план UX4, решение 0317) ---

/** Сколько строк среза нарушений читается: линий три, исполнителей столько, сколько сотрудников. */
const SLA_BREAKDOWN_MAX = 500;

export type SlaShare = {
  total: number;
  breached: number;
  percent: number | null;
};
export type SlaBreakdownItem = {
  key: string | null;
  name: string | null;
  created: number;
  firstResponse: SlaShare;
  resolution: SlaShare;
};
export type SlaBreakdown = { period: Period; items: SlaBreakdownItem[] };

const slaBreakdownInput = periodInput.extend({
  by: z.enum(['queue', 'assignee']),
});

/**
 * Сроки по текущей линии или текущему исполнителю за период: доля в срок и число нарушений по первому ответу и по
 * решению, счёт тот же, что у обзора. Больше нарушений выше, при равенстве больше обращений. Видят те же, кто видит
 * срез по организациям (решение 14 плана M8). Линия и исполнитель текущие, а не на момент нарушения (решение 0317).
 */
export async function getSlaBreakdown(
  ctx: StaffContext,
  input: unknown,
  now: Date = new Date(),
): Promise<SlaBreakdown> {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const data = parseInput(slaBreakdownInput, input ?? {});
  const { period } = await resolvePeriod(ctx, data, now);
  const rows = await withActor(ctx.actor, (tx) =>
    breakdownTx(tx, { from: period.from, to: period.to }, data.by, now, {
      limit: SLA_BREAKDOWN_MAX,
      offset: 0,
    }),
  );
  const names =
    data.by === 'assignee'
      ? await namesOf(
          ctx.actor,
          rows.flatMap((row) => (row.key ? [row.key] : [])),
        )
      : null;
  const share = (total: number, ok: number): SlaShare => ({
    total,
    breached: total - ok,
    percent: percent(ok, total),
  });
  const items = rows.map((row) => ({
    key: row.key,
    name: row.key && names ? (names.get(row.key) ?? null) : null,
    created: row.created,
    firstResponse: share(row.firstResponseTotal, row.firstResponseOk),
    resolution: share(row.resolutionTotal, row.resolutionOk),
  }));
  const breaches = (item: SlaBreakdownItem) =>
    item.firstResponse.breached + item.resolution.breached;
  items.sort(
    (a, b) =>
      breaches(b) - breaches(a) ||
      b.created - a.created ||
      String(a.key).localeCompare(String(b.key)),
  );
  return { period, items };
}

export type PickupBreakdown = {
  period: Period;
  items: { line: string; total: number; missed: number; percent: number | null }[];
};

/**
 * "Взято в работу в срок" по линиям (FR-LINE-06; план HDR2, 1.3, решение 0666): передачи периода, которые взяли или не
 * взяли к сроку, записанному при передаче. Ждущие своего срока не считаются. Видят те же, кто видит срез нарушений.
 */
export async function getPickupBreakdown(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<PickupBreakdown> {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const { period } = await resolvePeriod(ctx, parseInput(periodInput, input ?? {}), now);
  const rows = await withActor(ctx.actor, (tx) => pickupCountsTx(tx, period, now));
  return { period, items: rows.map((row) => ({ line: row.line, total: row.total, missed: row.total - row.ok, percent: percent(row.ok, row.total) })) };
}

/** Отчёт организации считается за последние 90 дней, как NPS на карточке (план SQ1, решение 0424). */
export const ORG_SLA_DAYS = 90;

export type OrgSlaSummary = {
  period: Period;
  created: number;
  resolved: number;
  firstResponse: SlaShare;
  resolution: SlaShare;
  csatCount: number;
  csatAverage: number | null;
};

/**
 * Качество обслуживания одной организации за последние 90 дней (план SQ1, шаг SQ1-4): соблюдение сроков первого
 * ответа и решения, число нарушений и оценки обращений. Счёт тот же, что у обзора показателей; видят те, кому открыт
 * срез по организациям. Обращения с нарушениями выгружаются отчётом "Обращения" с фильтром организации.
 */
export async function orgSlaSummary(
  ctx: StaffContext,
  orgId: string,
  now: Date = new Date(),
): Promise<OrgSlaSummary | null> {
  if (!canSeeBreakdown(ctx)) return null;
  const id = z.uuid().safeParse(orgId);
  if (!id.success) throw new HdtError('invalid_input');
  const { period } = await resolvePeriod(
    ctx,
    { period: String(ORG_SLA_DAYS) },
    now,
  );
  const [row] = await withActor(ctx.actor, (tx) =>
    breakdownTx(
      tx,
      { from: period.from, to: period.to, orgId: id.data },
      'org',
      now,
      { limit: 1, offset: 0 },
    ),
  );
  const share = (total: number, ok: number): SlaShare => ({
    total,
    breached: total - ok,
    percent: percent(ok, total),
  });
  return {
    period,
    created: row?.created ?? 0,
    resolved: row?.resolved ?? 0,
    firstResponse: share(
      row?.firstResponseTotal ?? 0,
      row?.firstResponseOk ?? 0,
    ),
    resolution: share(row?.resolutionTotal ?? 0, row?.resolutionOk ?? 0),
    csatCount: row?.rated ?? 0,
    csatAverage: row?.csatAverage ?? null,
  };
}
