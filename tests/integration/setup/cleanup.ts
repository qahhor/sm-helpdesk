import type { Pool } from 'pg';

// Очистка таблиц перед каждым тестом (план W14, мера 2).
//
// Раньше каждый тест начинался с TRUNCATE всех таблиц схем public и auth: 123 таблицы, у каждой новые файлы кучи и
// индексов, 0,2-0,4 секунды на тест при том, что тест заполняет несколько таблиц. Теперь полная очистка идёт перед
// первым тестом файла, а между тестами файла удаляются строки только тех таблиц, где они есть.
//
// Что сохранено от TRUNCATE:
// - те же блокировки: ACCESS EXCLUSIVE на все таблицы до проверки, поэтому незавершённая транзакция прошлого теста
//   дожидается так же, как раньше, и её строки не попадают в следующий тест;
// - счётчики номеров начинают с начала (RESTART IDENTITY);
// - таблица, которой тест не касался, остаётся ровно в том виде, в каком её оставил бы TRUNCATE: пустой файл и
//   статистика "не собиралась".
// Когда идёт полная очистка, как раньше: первый тест файла; тест собирал статистику (ANALYZE, проверки планов
// запросов) или строил индекс, то есть в pg_class есть статистика; в таблице больше BIG_TABLE_BYTES (наборы на десятки
// тысяч строк: удаление строк оставило бы мёртвые строки и раздутые индексы следующим тестам файла); задана
// HUB_TEST_FULL_TRUNCATE=1.
//
// Удаление идёт под суперпользователем с session_replication_role = replica: без триггеров строк и проверок внешних
// ключей, как и TRUNCATE. Триггеры ENABLE ALWAYS в схеме есть только на INSERT и UPDATE.

const SCHEMAS = `'public', 'auth'`;
const BIG_TABLE_BYTES = 1024 * 1024;

type TableState = { name: string; bytes: string; analyzed: boolean };

let firstInFile = true;
/** Сколько очисток файла прошло каждым способом: печатает HUB_TEST_CLEANUP_REPORT=1. */
export const cleanupCounts = { full: 0, rows: 0 };

/** Возвращает false, когда таблиц нет: тест миграций удалил схему. */
async function truncateAll(owner: Pool): Promise<boolean> {
  // Таблицы библиотеки входа лежат в схеме auth и очищаются вместе с остальными.
  const tables = await owner.query<{ schemaname: string; tablename: string }>(
    `select schemaname, tablename from pg_tables where schemaname in (${SCHEMAS})`,
  );
  if (tables.rows.length === 0) return false;
  const names = tables.rows.map((row) => `"${row.schemaname}"."${row.tablename}"`).join(', ');
  await owner.query(`TRUNCATE ${names} RESTART IDENTITY CASCADE`);
  return true;
}

/**
 * Пустые таблицы и счётчики с начала перед тестом. Возвращает способ: full (TRUNCATE всех таблиц), rows (удаление
 * строк затронутых таблиц) или none (таблиц нет).
 */
export async function cleanTables(owner: Pool, root: Pool): Promise<'full' | 'rows' | 'none'> {
  if (firstInFile || process.env.HUB_TEST_FULL_TRUNCATE === '1') {
    firstInFile = false;
    if (!(await truncateAll(owner))) return 'none';
    cleanupCounts.full += 1;
    return 'full';
  }
  const client = await root.connect();
  let done: 'full' | 'rows' | null = null;
  try {
    const names = await client.query<{ name: string }>(
      `select format('%I.%I', n.nspname, c.relname) as name
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in (${SCHEMAS}) and c.relkind in ('r', 'p') order by 1`,
    );
    if (names.rows.length === 0) return 'none';
    await client.query(`begin; lock table ${names.rows.map((row) => row.name).join(', ')} in access exclusive mode`);
    const tables = await client.query<TableState>(
      `select format('%I.%I', n.nspname, c.relname) as name, pg_relation_size(c.oid) as bytes,
              c.reltuples <> -1 or c.relkind = 'p' as analyzed
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in (${SCHEMAS}) and c.relkind in ('r', 'p')`,
    );
    const heavy = tables.rows.some((table) => table.analyzed || Number(table.bytes) > BIG_TABLE_BYTES);
    if (!heavy) {
      const touched = tables.rows.filter((table) => Number(table.bytes) > 0);
      // Счётчики, которыми владеют колонки таблиц: их же сбрасывает TRUNCATE ... RESTART IDENTITY. Сбрасываются только
      // тронутые. CASE нужен: планировщик вправе вычислить pg_sequence_last_value раньше условия relkind, а на
      // таблице функция падает.
      const sequences = await client.query<{ name: string }>(
        `select format('%I.%I', sn.nspname, s.relname) as name
           from pg_class s join pg_namespace sn on sn.oid = s.relnamespace
           join pg_depend d on d.classid = 'pg_class'::regclass and d.objid = s.oid and d.refclassid = 'pg_class'::regclass and d.deptype in ('a', 'i')
           join pg_class t on t.oid = d.refobjid join pg_namespace tn on tn.oid = t.relnamespace
          where s.relkind = 'S' and tn.nspname in (${SCHEMAS})
            and case when s.relkind = 'S' then pg_sequence_last_value(s.oid) end is not null`,
      );
      await client.query(
        [
          `set local session_replication_role = replica`,
          ...touched.map((table) => `delete from ${table.name}`),
          ...sequences.rows.map((sequence) => `alter sequence ${sequence.name} restart`),
          `commit`,
        ].join('; '),
      );
      done = 'rows';
    } else {
      await client.query('rollback');
    }
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (done === null) {
    if (!(await truncateAll(owner))) return 'none';
    done = 'full';
  }
  cleanupCounts[done] += 1;
  return done;
}

/**
 * Фоновый сбор статистики выключен у таблиц портала (global-setup.ts, проверка качества Q9). Тест миграций удаляет
 * схему и применяет миграции заново: пересозданные таблицы получают его обратно, и он посреди следующих тестов того же
 * воркера собирает статистику, после чего очистка без причины идёт полная, а планы запросов зависят от случая
 * (RD1 А5, решение 0402). Перед каждым тестом выключается снова; обычно таких таблиц нет и запрос ничего не меняет.
 */
export async function keepAutovacuumOff(root: Pool): Promise<void> {
  const tables = await root.query<{ name: string }>(
    `select format('%I.%I', n.nspname, c.relname) as name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in (${SCHEMAS}) and c.relkind = 'r'
        and not coalesce('autovacuum_enabled=false' = any (c.reloptions), false)`,
  );
  for (const { name } of tables.rows) await root.query(`alter table ${name} set (autovacuum_enabled = false)`);
}
