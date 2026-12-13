import { afterEach, expect, test } from 'vitest';
import { analyzeAll, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { cleanTables, keepAutovacuumOff } from './setup/cleanup';

// Очистка таблиц между тестами (план W14, мера 2; setup/cleanup.ts). Между тестами одного файла строки удаляются
// только из затронутых таблиц; тесты держат то, что давал TRUNCATE всех таблиц: пустые таблицы, счётчики с начала,
// ожидание незавершённой транзакции прошлого теста. Перед первым тестом этого файла setup/each.ts уже выполнил полную
// очистку, поэтому вызовы ниже идут как "между тестами".

type TableRow = { name: string; rows: number; bytes: number; reltuples: number; file: string };

async function tables(): Promise<TableRow[]> {
  const list = await pools.root.query<{ name: string; bytes: string; reltuples: number; file: string }>(
    `select format('%I.%I', n.nspname, c.relname) as name, pg_relation_size(c.oid) as bytes, c.reltuples, c.relfilenode::text as file
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'auth') and c.relkind in ('r', 'p') order by 1`,
  );
  const out: TableRow[] = [];
  for (const table of list.rows) {
    const count = await pools.root.query<{ n: number }>(`select count(*)::int as n from ${table.name}`);
    out.push({ name: table.name, rows: count.rows[0]?.n ?? 0, bytes: Number(table.bytes), reltuples: table.reltuples, file: table.file });
  }
  return out;
}

const usedSequences = async () =>
  (await pools.root.query<{ name: string }>(`select sequencename as name from pg_sequences where schemaname in ('public', 'auth') and last_value is not null`)).rows.map((row) => row.name);

afterEach(() => {
  delete process.env.HUB_TEST_FULL_TRUNCATE;
});

test('между тестами файла: строки удалены из всех таблиц, счётчики номеров с начала, нетронутые таблицы не пересоздаются', async () => {
  const before = await tables();
  const first = await seedTwoOrgs();
  const seeded = await tables();
  const touched = seeded.filter((table) => table.rows > 0).map((table) => table.name);
  expect(touched).toContain('public.hdt_tickets');
  expect(await usedSequences()).toContain('hdt_tickets_number_sq');

  expect(await cleanTables(pools.owner, pools.root)).toBe('rows');

  const after = await tables();
  expect(after.filter((table) => table.rows > 0).map((table) => table.name)).toEqual([]);
  expect(await usedSequences()).toEqual([]);
  // Таблица, которой набор не касался, осталась как после TRUNCATE: тот же пустой файл, статистика не собиралась.
  const untouched = after.filter((table) => !touched.includes(table.name) && (before.find((b) => b.name === table.name)?.bytes ?? 1) === 0);
  expect(untouched.length).toBeGreaterThan(20);
  for (const table of untouched) {
    expect(table.bytes, table.name).toBe(0);
    expect(table.reltuples, table.name).toBe(-1);
    expect(table.file, table.name).toBe(before.find((b) => b.name === table.name)?.file);
  }
  // Номера обращений после очистки идут с начала, как после RESTART IDENTITY: тот же набор получает те же номера.
  const numbers = (f: Awaited<ReturnType<typeof seedTwoOrgs>>) => Object.values(f.tickets).map((ticket) => ticket.number);
  const second = await seedTwoOrgs();
  expect(numbers(second)).toEqual(numbers(first));
});

test('после сбора статистики очистка полная: следующий тест не получает статистику и файлы прошлого', async () => {
  await seedTwoOrgs();
  await analyzeAll();
  const analyzed = await tables();
  expect(analyzed.some((table) => table.reltuples !== -1)).toBe(true);

  expect(await cleanTables(pools.owner, pools.root)).toBe('full');

  const after = await tables();
  for (const table of after) {
    expect(table.rows, table.name).toBe(0);
    expect(table.bytes, table.name).toBe(0);
    expect(table.reltuples, table.name).toBe(-1);
  }
});

test('таблица больше мегабайта очищается полностью: мёртвые строки большого набора не остаются следующему тесту', async () => {
  await pools.root.query(`insert into hdc_rate_limits (code, window_on, hits) select 'w14-' || g, now(), 1 from generate_series(1, 20000) g`);
  const big = (await tables()).find((table) => table.name === 'public.hdc_rate_limits');
  expect(big?.bytes).toBeGreaterThan(1024 * 1024);

  expect(await cleanTables(pools.owner, pools.root)).toBe('full');

  const after = (await tables()).find((table) => table.name === 'public.hdc_rate_limits');
  expect(after).toMatchObject({ rows: 0, bytes: 0 });
  expect(after?.file).not.toBe(big?.file);
});

test('незавершённая транзакция прошлого теста: очистка ждёт её конца и удаляет её строки', async () => {
  const straggler = await pools.root.connect();
  let settled = false;
  try {
    await straggler.query('begin');
    await straggler.query(`insert into hdc_rate_limits (code, window_on, hits) values ('w14-straggler', now(), 1)`);
    const cleaning = cleanTables(pools.owner, pools.root).then((how) => {
      settled = true;
      return how;
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(settled).toBe(false);
    await straggler.query('commit');
    expect(await cleaning).toBe('rows');
  } finally {
    await straggler.query('rollback').catch(() => {});
    straggler.release();
  }
  expect((await pools.root.query(`select count(*)::int as n from hdc_rate_limits`)).rows[0].n).toBe(0);
});

test('HUB_TEST_FULL_TRUNCATE=1 возвращает прежнюю очистку: TRUNCATE всех таблиц перед каждым тестом', async () => {
  await seedTwoOrgs();
  const seeded = (await tables()).find((table) => table.name === 'public.hdt_tickets');
  process.env.HUB_TEST_FULL_TRUNCATE = '1';
  expect(await cleanTables(pools.owner, pools.root)).toBe('full');
  const after = (await tables()).find((table) => table.name === 'public.hdt_tickets');
  expect(after).toMatchObject({ rows: 0, bytes: 0 });
  expect(after?.file).not.toBe(seeded?.file);
});

test('таблицы, пересозданные тестом миграций, снова без фонового сбора статистики (RD1 А5)', async () => {
  // Тест миграций удаляет схему и применяет миграции заново: новые таблицы получают фоновый сбор статистики, и он
  // посреди следующего файла делает очистку полной (падение "expected full to be rows" в полном прогоне 12.12.2026).
  await pools.root.query('alter table public.hdt_tickets reset (autovacuum_enabled)');
  await keepAutovacuumOff(pools.root);
  const options = await pools.root.query<{ name: string }>(
    `select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'auth') and c.relkind = 'r' and not coalesce('autovacuum_enabled=false' = any (c.reloptions), false)`,
  );
  expect(options.rows).toEqual([]);
});
