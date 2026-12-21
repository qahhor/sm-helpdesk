import { expect, test } from 'vitest';
import { getAuthPool } from '@/db/auth-client';
import { getAppPool } from '@/db/client';
import { pools } from './helpers/db';
import { workerDatabase } from './setup/worker-database';

// База воркера (план W14, мера 1; setup/worker-env.ts). Файлы идут параллельно и очищают все таблицы перед каждым
// тестом: изоляция файлов держится на том, что каждое подключение воркера, и тестов, и приложения, ведёт в его
// собственную базу.

const poolId = Number(process.env.VITEST_POOL_ID ?? '1');
const database = async (pool: { query: (text: string) => Promise<{ rows: { name: string }[] }> }) =>
  (await pool.query('select current_database() as name')).rows[0]?.name;

test('все подключения воркера ведут в его базу: четыре роли тестов и два пула приложения', async () => {
  const expected = workerDatabase(poolId);
  expect(process.env.HUB_DB_NAME).toBe(expected);
  for (const pool of [pools.owner, pools.app, pools.auth, pools.root, getAppPool(), getAuthPool()]) expect(await database(pool)).toBe(expected);
});

test('базы воркеров разные, первая остаётся hub; воркеру без подготовленной базы подключаться некуда', () => {
  expect(workerDatabase(1)).toBe('hub');
  const names = [1, 2, 3, 4, 5, 6].map(workerDatabase);
  expect(new Set(names).size).toBe(names.length);
  expect(poolId).toBeLessThanOrEqual(Number(process.env.HUB_TEST_DATABASES));
});

test('сервер Typesense у воркера свой: адрес из перечня по номеру воркера', () => {
  const urls = (process.env.TYPESENSE_TEST_URLS ?? '').split(',').filter(Boolean);
  // Typesense выключен (TYPESENSE_TESTS=0) или не поднялся: тесты поиска пропускаются, проверять нечего.
  if (urls.length === 0) {
    expect(process.env.HUB_REQUIRE_TYPESENSE).not.toBe('1');
    expect(process.env.TYPESENSE_TEST_SKIP).toBeTruthy();
    expect(process.env.TYPESENSE_TEST_URL).toBeUndefined();
    return;
  }
  expect(process.env.TYPESENSE_TEST_SKIP).toBeUndefined();
  expect(urls.length).toBe(Number(process.env.HUB_TEST_DATABASES));
  expect(new Set(urls).size).toBe(urls.length);
  expect(process.env.TYPESENSE_TEST_URL).toBe(urls[poolId - 1]);
});
