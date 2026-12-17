// Сверка данных до и после миграций на копии базы (волна W15, B2.2; решение 0227; порядок репетиции в
// docs/archive/plans/K2-report.md, раздел "Миграции K1 и K2 на базе пилотного вида").
//
// Запуск: node scripts/rehearsal/pilot-upgrade-compare.mjs <база до> <база после>
// Адрес сервера берётся из DATABASE_URL_SUPERUSER (файл .env): сценарий только читает обе базы.
//
// Для каждой таблицы схем public и auth базы "до" считается число строк и отпечаток строк по колонкам, которые были
// в базе "до"; то же по тем же колонкам в базе "после". Таблица без различий: данные этапа миграции не тронули.
// Таблица с различиями печатается с числом изменённых строк и именами изменённых колонок: их разбирает человек
// (ожидаемые переносы описаны в отчёте). Код выхода 1, если таблица пропала или строк стало меньше.

import pg from 'pg';

const [before, after] = process.argv.slice(2);
if (!before || !after) {
  console.error('Нужны два имени базы: до и после миграций');
  process.exit(2);
}
if (!process.env.DATABASE_URL_SUPERUSER) process.loadEnvFile('.env');

const connect = async (database) => {
  const url = new URL(process.env.DATABASE_URL_SUPERUSER ?? '');
  url.pathname = `/${database}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  return client;
};
const ident = (name) => `"${name.replaceAll('"', '""')}"`;

const [a, b] = [await connect(before), await connect(after)];
let lost = 0;
try {
  const tables = await a.query(
    `select table_schema as schema, table_name as name, array_agg(column_name::text order by ordinal_position) as columns
       from information_schema.columns
      where table_schema in ('public', 'auth') and table_name in (select tablename from pg_tables where schemaname in ('public', 'auth'))
      group by 1, 2 order by 1, 2`,
  );
  const report = [];
  for (const { schema, name, columns } of tables.rows) {
    const table = `${ident(schema)}.${ident(name)}`;
    const exists = await b.query(`select array_agg(column_name::text) as columns from information_schema.columns where table_schema = $1 and table_name = $2`, [schema, name]);
    const kept = exists.rows[0]?.columns ?? null;
    if (!kept) {
      report.push({ table: `${schema}.${name}`, before: '?', after: 'таблицы нет', changed: '' });
      lost += 1;
      continue;
    }
    const dropped = columns.filter((column) => !kept.includes(column));
    const common = columns.filter((column) => kept.includes(column));
    // Строка как jsonb по общим колонкам; ключ строки: первичный ключ, а без него вся строка.
    const pk = await a.query(
      `select array_agg(att.attname::text order by k.ord) as columns from pg_index i
         join lateral unnest(i.indkey) with ordinality k(attnum, ord) on true
         join pg_attribute att on att.attrelid = i.indrelid and att.attnum = k.attnum
        where i.indrelid = $1::regclass and i.indisprimary`,
      [table],
    );
    const key = (pk.rows[0]?.columns ?? common).map((column) => `${ident(column)}::text`).join(` || '|' || `);
    const rowsSql = `select ${key} as k, to_jsonb(t) as j from (select ${common.map(ident).join(', ')} from ${table}) t`;
    const [rowsA, rowsB] = [new Map((await a.query(rowsSql)).rows.map((r) => [r.k, r.j])), new Map((await b.query(rowsSql)).rows.map((r) => [r.k, r.j]))];
    let missing = 0;
    let changedRows = 0;
    const changedColumns = new Set();
    for (const [k, row] of rowsA) {
      const other = rowsB.get(k);
      if (!other) {
        missing += 1;
        continue;
      }
      let differs = false;
      for (const column of common) {
        if (JSON.stringify(row[column]) !== JSON.stringify(other[column])) {
          changedColumns.add(column);
          differs = true;
        }
      }
      if (differs) changedRows += 1;
    }
    if (missing > 0) lost += 1;
    if (missing > 0 || changedRows > 0 || dropped.length > 0 || rowsB.size !== rowsA.size) {
      report.push({
        table: `${schema}.${name}`,
        before: rowsA.size,
        after: rowsB.size,
        changed: [
          missing > 0 ? `пропало строк: ${missing}` : '',
          changedRows > 0 ? `изменено строк: ${changedRows} (${[...changedColumns].join(', ')})` : '',
          dropped.length > 0 ? `нет колонок: ${dropped.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; '),
      });
    }
  }
  console.log(`Таблиц в базе "до": ${tables.rows.length}. С различиями: ${report.length}.`);
  for (const row of report) console.log(`${row.table}: строк ${row.before} -> ${row.after}${row.changed ? `; ${row.changed}` : ''}`);
} finally {
  await a.end();
  await b.end();
}
process.exit(lost > 0 ? 1 : 0);
