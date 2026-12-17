import '@/wiring';
import { appendFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';
import { closeAuthPool } from '@/db/auth-client';
import { closeAppPool } from '@/db/client';
import { migrate } from '../../../scripts/db/migrate.mjs';
import { pools } from '../helpers/db';
import { nestedSite, setBaseNestedHook } from '../helpers/tx';
import { cleanTables, cleanupCounts, keepAutovacuumOff } from './cleanup';
import { NESTED_TX_ALLOWED } from './nested-tx-allowed';

// Схема воркера догоняет миграции перед каждым файлом (решение 0572). Файлы, которые сносят схему и прогоняют миграции
// заново (dropMigratedObjects), под нагрузкой не укладывались во время теста: схема оставалась без поздних миграций, и
// десятки следующих файлов того же воркера падали каскадом ("нет столбца expires_on"). migrate() держит блокировку,
// поэтому догоняющий запуск ждёт недоделанный и применяет остальное.
const MIGRATION_FILES = readdirSync(resolve(import.meta.dirname, '../../../drizzle')).filter((name) => name.endsWith('.sql')).length;
beforeAll(async () => {
  const applied = await pools.owner.query<{ n: number }>('select count(*)::int as n from migrations.applied').catch(() => null);
  if ((applied?.rows[0]?.n ?? 0) < MIGRATION_FILES) await migrate();
});

// Перед каждым тестом таблицы предметной области и библиотеки входа пусты, счётчики номеров идут с начала. Перед первым
// тестом файла это TRUNCATE всех таблиц под ролью владельца, между тестами файла удаление строк затронутых таблиц
// (setup/cleanup.ts, план W14).
beforeEach(async () => {
  // Таблиц нет (тест миграций удалил схему): возвращать нечего и некуда.
  if ((await cleanTables(pools.owner, pools.root)) === 'none') return;
  await keepAutovacuumOff(pools.root);
  // Три пространства знаний по умолчанию и уровни ролей пишет миграция 0144 (веха K0): без них статья не получает
  // пространство. После очистки их возвращает та же функция базы, что вызывает миграция.
  await pools.root.query(`select app.hdk_default_spaces()`);
  // Шаблоны статей по умолчанию (веха K1, задача 5, миграция 0151) возвращает та же функция, что вызывает миграция.
  await pools.root.query(`select app.hdk_default_templates()`);
  // Задачи pg-boss прошлого теста (проверка качества, Q22): тест с настоящей очередью не должен получить чужую задачу.
  // Схема pgboss вне списка выше: её таблицы создаёт скрипт миграций, очищаются только задачи.
  await pools.root.query(`delete from pgboss.job`);
});

afterAll(async () => {
  // HUB_TEST_CLEANUP_REPORT=файл: сколько очисток файла прошло полным TRUNCATE и сколько удалением строк.
  if (process.env.HUB_TEST_CLEANUP_REPORT) appendFileSync(process.env.HUB_TEST_CLEANUP_REPORT, `${cleanupCounts.full} ${cleanupCounts.rows}\n`);
  await closeAppPool();
  await closeAuthPool();
  await Promise.all(Object.values(pools).map((pool) => pool.end()));
});

// Транзакция внутри транзакции (проверка качества, Q12): обратный вызов withActor позвал функцию, которая сама
// открывает транзакцию. Каждый тест собирает такие места; место, которого нет в списке известных, роняет тест.
// NESTED_TX_REPORT=файл: вместо падения места пишутся в файл (так собирается список после большой переделки).
const nestedSites = new Set<string>();
beforeEach(() => {
  nestedSites.clear();
  setBaseNestedHook((found) => nestedSites.add(nestedSite(found)));
});
afterEach(() => {
  setBaseNestedHook(null);
  const fresh = [...nestedSites].filter((site) => !NESTED_TX_ALLOWED.has(site)).sort();
  if (process.env.NESTED_TX_REPORT) {
    if (nestedSites.size > 0) appendFileSync(process.env.NESTED_TX_REPORT, `${[...nestedSites].join('\n')}\n`);
    return;
  }
  expect(fresh, 'транзакция открыта внутри другой транзакции: вынесите чтение до withActor (tests/integration/setup/nested-tx-allowed.ts)').toEqual([]);
});
