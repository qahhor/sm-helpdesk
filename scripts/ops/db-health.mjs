#!/usr/bin/env node
// Отчёт о здоровье базы раз в месяц (план DB1, задача DB1-4; решение 0333). Только читает статистику PostgreSQL:
// неиспользуемые индексы (ни одного чтения с последнего сброса статистики), доля мёртвых строк и доля обновлений без
// записи в индексы (HOT) по таблицам. Имена таблиц и индексов и числа, значений из строк в отчёте нет.
//
// Запуск на сервере: DATABASE_URL_SUPERUSER=... node scripts/ops/db-health.mjs (docs/runbooks/launch.md). Имя базы
// портала берётся из HUB_DB_NAME, по умолчанию hub.
// Статистика копится с последнего перезапуска или сброса: отчёт осмыслен после 2-4 недель работы.
import pg from 'pg';

/** Сколько таблиц показывать: самые изменяемые. */
const TOP_TABLES = 15;

/**
 * @typedef {{ index: string; table: string; sizeMb: number }} UnusedIndex
 * @typedef {{ table: string; updates: number; hotPercent: number; live: number; deadPercent: number; lastAutovacuum: string | null }} TableRow
 * @typedef {{ statsSince: string | null; unusedIndexes: UnusedIndex[]; tables: TableRow[] }} DbHealth
 */

/**
 * @param {import('pg').ClientBase} client подключение к базе портала
 * @returns {Promise<DbHealth>}
 */
export async function dbHealth(client) {
  const since = await client.query(`select stats_reset::text as since from pg_stat_database where datname = current_database()`);
  // Уникальные индексы и ключи не считаются: они держат правило данных, даже если по ним не ищут.
  const unused = await client.query(`
    select s.indexrelname::text as index, s.relname::text as "table",
           round(pg_relation_size(s.indexrelid) / 1048576.0, 1)::float as "sizeMb"
      from pg_stat_user_indexes s join pg_index i on i.indexrelid = s.indexrelid
     where s.schemaname = 'public' and s.idx_scan = 0 and not i.indisunique and not i.indisprimary
     order by pg_relation_size(s.indexrelid) desc, 1`);
  // Таблицы из набора: самые изменяемые и всегда hdt_tickets и hdn_outbox (горячие таблицы разбора DB1).
  const tables = await client.query(
    `select relname::text as "table", n_tup_upd::float as updates,
            case when n_tup_upd = 0 then 0 else round(100.0 * n_tup_hot_upd / n_tup_upd, 1) end::float as "hotPercent",
            n_live_tup::float as live,
            case when n_live_tup + n_dead_tup = 0 then 0 else round(100.0 * n_dead_tup / (n_live_tup + n_dead_tup), 1) end::float as "deadPercent",
            greatest(last_autovacuum, last_vacuum)::text as "lastAutovacuum"
       from pg_stat_user_tables
      where schemaname = 'public'
        and (relname in ('hdt_tickets', 'hdn_outbox')
             or relid in (select relid from pg_stat_user_tables where schemaname = 'public'
                           order by n_tup_ins + n_tup_upd + n_tup_del desc limit $1))
      order by n_tup_ins + n_tup_upd + n_tup_del desc, 1`,
    [TOP_TABLES],
  );
  return { statsSince: since.rows[0]?.since ?? null, unusedIndexes: unused.rows, tables: tables.rows };
}

/** @param {DbHealth} report */
export function formatDbHealth(report) {
  const lines = [`Статистика с: ${report.statsSince ?? 'не сбрасывалась'}`, '', 'Неиспользуемые индексы (ни одного чтения):'];
  if (report.unusedIndexes.length === 0) lines.push('  нет');
  for (const row of report.unusedIndexes) lines.push(`  ${row.index} (${row.table}), ${row.sizeMb} МБ`);
  lines.push('', 'Таблицы: обновлений, доля HOT, живых строк, доля мёртвых, последняя очистка');
  for (const row of report.tables)
    lines.push(`  ${row.table}: ${row.updates}, HOT ${row.hotPercent}%, ${row.live}, мёртвых ${row.deadPercent}%, ${row.lastAutovacuum ?? 'не было'}`);
  return lines.join('\n');
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL_SUPERUSER;
  if (!url) {
    console.error('Задайте DATABASE_URL_SUPERUSER: адрес базы портала под суперпользователем');
    process.exit(1);
  }
  // Адрес суперпользователя ведёт к любой базе сервера (как у scripts/db/bootstrap.mjs): отчёт читает базу портала.
  const dbUrl = new URL(url);
  dbUrl.pathname = `/${process.env.HUB_DB_NAME ?? 'hub'}`;
  const client = new pg.Client({ connectionString: dbUrl.toString() });
  await client.connect();
  try {
    console.log(formatDbHealth(await dbHealth(client)));
  } finally {
    await client.end();
  }
}
