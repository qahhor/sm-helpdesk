import 'server-only';
import { and, inArray, lt, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { kbArticleMetricsDaily } from '../schema';

// Модуль hdk, слой core: дневной свод показателей статьи (план HDK2, М20; миграция 0554). Ночная задача
// kb.metrics_daily сводит исходы подсказки и ответы справки по статье и дню (UTC), показ складывает свод с живыми
// событиями последних суток и не раскрывает массивы статей всех событий периода.

/** День по UTC за minus суток до now, текстом YYYY-MM-DD. */
export const utcDay = (now: Date, minus: number): string => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - minus)).toISOString().slice(0, 10);

/** Начало дня по UTC как timestamptz: граница событий дня. */
export const dayStart = (day: string): SQL => sql`(${day}::date)::timestamp at time zone 'UTC'`;

/** Пересчитывает свод одного дня: строки дня заменяются заново посчитанными. Возвращает число статей дня. */
export async function rollupMetricsDayTx(tx: Tx, day: string): Promise<number> {
  await tx.delete(kbArticleMetricsDaily).where(sql`${kbArticleMetricsDaily.day} = ${day}::date`);
  const inserted = await tx.execute(sql`
    insert into hdk_article_metrics_daily (article_id, day, shown, helped, tickets_after, answers)
    select x.article_id, ${day}::date, sum(x.shown), sum(x.helped), sum(x.after), sum(x.answers)
      from (
        select a.id as article_id, 1 as shown,
               (e.outcome = 'helped' and e.helped_article_id = a.id)::int as helped,
               (e.outcome = 'ticket_created' and a.id = any(e.opened_article_ids))::int as after,
               0 as answers
          from hdk_deflection_events e
          cross join lateral unnest(e.shown_article_ids) as a(id)
         where e.created_on >= ${dayStart(day)} and e.created_on < ${dayStart(day)} + interval '1 day'
        union all
        select a.id, 0, 0, 0, 1
          from hdk_answers k
          cross join lateral unnest(k.article_ids) as a(id)
         where k.created_on >= ${dayStart(day)} and k.created_on < ${dayStart(day)} + interval '1 day'
      ) x
      join hdk_articles ar on ar.article_id = x.article_id
     group by x.article_id`);
  return inserted.rowCount ?? 0;
}

/**
 * Дни раньше before с событиями, но без строк свода (первый запуск, пропущенные ночи): последние первыми, не больше
 * limit. День без событий строк не даёт и сюда не попадает.
 */
export async function missingMetricsDaysTx(tx: Tx, before: string, limit: number): Promise<string[]> {
  const rows = await tx.execute<{ day: string }>(sql`
    select s.d::text as day
      from (
        select distinct (created_on at time zone 'UTC')::date as d from hdk_deflection_events where created_on < ${dayStart(before)}
        union
        select distinct (created_on at time zone 'UTC')::date from hdk_answers where created_on < ${dayStart(before)}
      ) s
     where not exists (select 1 from hdk_article_metrics_daily m where m.day = s.d)
     order by s.d desc
     limit ${limit}`);
  return rows.rows.map((row) => row.day);
}

export type DailyMetrics = { shown: number; helped: number; after: number; answers: number };

/** Свод статей за дни [from, before): from null - с начала хранения. */
export async function dailyMetricsTx(tx: Tx, articleIds: readonly string[], from: string | null, before: string): Promise<Map<string, DailyMetrics>> {
  const t = kbArticleMetricsDaily;
  const rows = await tx
    .select({
      articleId: t.articleId,
      shown: sql<number>`sum(${t.shown})::int`,
      helped: sql<number>`sum(${t.helped})::int`,
      after: sql<number>`sum(${t.ticketsAfter})::int`,
      answers: sql<number>`sum(${t.answers})::int`,
    })
    .from(t)
    .where(and(inArray(t.articleId, [...articleIds]), lt(t.day, before), from ? sql`${t.day} >= ${from}::date` : undefined))
    .groupBy(t.articleId);
  return new Map(rows.map((row) => [row.articleId, { shown: Number(row.shown), helped: Number(row.helped), after: Number(row.after), answers: Number(row.answers) }]));
}

/** Свод старше срока хранения событий удаляется вместе с ними. */
export async function cleanupMetricsDailyTx(tx: Tx, before: string): Promise<number> {
  const removed = await tx.execute(sql`delete from hdk_article_metrics_daily where day < ${before}::date`);
  return removed.rowCount ?? 0;
}

/**
 * Статьи с обращениями после чтения за дни [from, сегодня] (список "Требуют внимания", план HDK2, М23): свод до
 * liveFrom и живые события с liveFrom. Признак: не меньше min обращений и не меньше percent процентов показов.
 */
export async function afterReadingFlaggedTx(tx: Tx, from: string, liveFrom: string, min: number, percent: number): Promise<string[]> {
  const rows = await tx.execute<{ article_id: string }>(sql`
    select x.article_id
      from (
        select article_id, shown, tickets_after as after
          from hdk_article_metrics_daily
         where day >= ${from}::date and day < ${liveFrom}::date
        union all
        select a.id, 1, (e.outcome = 'ticket_created' and a.id = any(e.opened_article_ids))::int
          from hdk_deflection_events e
          cross join lateral unnest(e.shown_article_ids) as a(id)
         where e.created_on >= ${dayStart(liveFrom)}
      ) x
     group by x.article_id
    having sum(x.after) >= ${min} and sum(x.after) * 100 >= ${percent} * sum(x.shown)`);
  return rows.rows.map((row) => row.article_id);
}
