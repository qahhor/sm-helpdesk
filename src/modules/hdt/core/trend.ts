import 'server-only';
import { and, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { tickets } from '../schema';
import { counters, FINISHED_ON, inPeriod, noProblem, ofLine, ofOrg, type Range, RESOLVED } from './metrics';

// Модуль hdt, слой core: динамика и нагрузка (план INT1, шаг INT1-4, решение 0435). Те же определения, что у сводки
// (core/metrics.ts): обращения периода по дате создания, "решено" и сроки так же. Корзины по дню или неделе в поясе
// календаря SLA. Решено в корзине и открыто на конец корзины считаются по датам решения, без истории статусов.
// Каждый ряд одним запросом по индексу даты создания или решения, без таблиц накопления и без кеша.

export type TrendUnit = 'day' | 'week';
export type TrendCreatedRow = { bucket: string; created: number; resolved: number; firstResponseTotal: number; firstResponseOk: number; resolutionTotal: number; resolutionOk: number; rated: number; csatAverage: number | null };

const bucketOf = (column: SQL | typeof tickets.createdOn, unit: TrendUnit, timeZone: string) =>
  sql<string>`to_char(date_trunc(${unit}, ${column} at time zone ${timeZone}), 'YYYY-MM-DD')`;

/** Начала корзин периода 'ГГГГ-ММ-ДД' (неделя с понедельника), по порядку. */
export async function trendBucketsTx(tx: Tx, range: Range, unit: TrendUnit, timeZone: string): Promise<string[]> {
  const rows = await tx.execute<{ bucket: string }>(sql`
    select to_char(g, 'YYYY-MM-DD') as bucket
    from generate_series(
      date_trunc(${unit}, ${range.from.toISOString()}::timestamptz at time zone ${timeZone}),
      (${range.to.toISOString()}::timestamptz at time zone ${timeZone}) - interval '1 second',
      ${`1 ${unit}`}::interval
    ) g`);
  return rows.rows.map((row) => row.bucket);
}

/** Счётчики обращений, созданных в каждой корзине (сводка по корзинам). */
export async function trendCreatedTx(tx: Tx, range: Range, unit: TrendUnit, timeZone: string, now: Date): Promise<TrendCreatedRow[]> {
  const c = counters(now);
  const bucket = bucketOf(tickets.createdOn, unit, timeZone);
  return tx
    .select({
      bucket,
      created: c.created,
      resolved: c.resolved,
      firstResponseTotal: c.firstResponseTotal,
      firstResponseOk: c.firstResponseOk,
      resolutionTotal: c.resolutionTotal,
      resolutionOk: c.resolutionOk,
      rated: c.rated,
      csatAverage: c.csatAverage,
    })
    .from(tickets)
    .where(inPeriod(range))
    // По номеру колонки: выражение с параметрами в select и group by получает разные номера параметров.
    .groupBy(sql`1`);
}

/**
 * Решено в корзине: обращения с датой решения в корзине, когда бы они ни были созданы. Отбор по дате завершения: у
 * решённого она и есть дата решения, а индекс hdt_tickets_i26 по ней уже есть (HDT2, М13).
 */
export async function trendResolvedTx(tx: Tx, range: Range, unit: TrendUnit, timeZone: string): Promise<{ bucket: string; resolved: number }[]> {
  const bucket = bucketOf(sql`${tickets.resolvedOn}`, unit, timeZone);
  return tx
    .select({ bucket, resolved: sql<number>`count(*)::int` })
    .from(tickets)
    .where(and(RESOLVED, sql`${FINISHED_ON} >= ${range.from.toISOString()}::timestamptz`, sql`${FINISHED_ON} < ${range.to.toISOString()}::timestamptz`, noProblem(range), ofLine(range), ofOrg(range)))
    .groupBy(sql`1`);
}

/**
 * Открыто на конец каждой корзины: создано раньше конца и не решено к концу (по дате решения). Дубли и закрытые без
 * решения (спам, снятые) не входят. Конец корзины не позже конца периода.
 *
 * Один проход по обращениям (HDT2, М13): каждое даёт событие +1 в момент создания и -1 в момент решения (не раньше
 * создания). Открыто на конец корзины: сумма событий раньше её конца, то есть накопительная сумма по корзинам, где
 * события до начала периода собраны в первую корзину. Раньше на каждую корзину был свой подзапрос по всей истории:
 * за год по неделям 53 прохода.
 */
export async function trendOpenTx(tx: Tx, range: Range, unit: TrendUnit, timeZone: string): Promise<{ bucket: string; open: number }[]> {
  const problem = range.withoutProblems ? sql`and t.known_problem_id is null` : sql``;
  const line = range.line === 'sales' ? sql`and t.queue = 'sales'` : range.line === 'support' ? sql`and t.queue <> 'sales'` : sql``;
  const to = sql`${range.to.toISOString()}::timestamptz`;
  const first = sql`date_trunc(${unit}, ${range.from.toISOString()}::timestamptz at time zone ${timeZone})`;
  const rows = await tx.execute<{ bucket: string; open: number }>(sql`
    with t as materialized (
      select t.created_on, case when t.resolved_on is not null then greatest(t.created_on, t.resolved_on) end as resolved_on
        from hdt_tickets t
       where t.created_on < ${to}
         and t.merged_into_id is null
         and not (t.status in ('resolved', 'closed') and t.resolved_on is null)
         ${problem}
         ${line}
         ${range.orgId ? sql`and t.org_id = ${range.orgId}::uuid` : sql``}
    ), moves as (
      select created_on as at, 1 as delta from t
      union all
      select resolved_on, -1 from t where resolved_on < ${to}
    ), per as (
      select greatest(date_trunc(${unit}, at at time zone ${timeZone}), ${first}) as g, sum(delta) as n from moves group by 1
    )
    select to_char(g, 'YYYY-MM-DD') as bucket, (sum(coalesce(per.n, 0)) over (order by g))::int as open
      from generate_series(${first}, (${range.to.toISOString()}::timestamptz at time zone ${timeZone}) - interval '1 second', ${`1 ${unit}`}::interval) g
      left join per using (g)
     order by g`);
  return rows.rows;
}

/** Создано по дню недели (1 понедельник ... 7 воскресенье) и часу в поясе календаря. */
export async function heatmapTx(tx: Tx, range: Range, timeZone: string): Promise<{ weekday: number; hour: number; created: number }[]> {
  const weekday = sql<number>`extract(isodow from ${tickets.createdOn} at time zone ${timeZone})::int`;
  const hour = sql<number>`extract(hour from ${tickets.createdOn} at time zone ${timeZone})::int`;
  return tx.select({ weekday, hour, created: sql<number>`count(*)::int` }).from(tickets).where(inPeriod(range)).groupBy(sql`1`, sql`2`);
}
