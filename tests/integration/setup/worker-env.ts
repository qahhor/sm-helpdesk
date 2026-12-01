// Окружение воркера (план W14, мера 1). Файлы интеграционных тестов идут параллельно, и каждый воркер Vitest работает со
// своей базой и своим сервером Typesense: тесты очищают все таблицы перед каждым тестом, общая база сделала бы файлы
// видимыми друг другу. Базы воркеров создаёт global-setup.ts копией готовой базы hub (CREATE DATABASE ... TEMPLATE).
//
// Файл идёт первым в setupFiles: переменные окружения воркера переписываются до того, как модули приложения и
// helpers/db.ts прочитают адреса. Воркер 1 остаётся на базе hub: при одном воркере (проекты eval и perf) ничего не
// меняется.
import { workerDatabase } from './worker-database';

const poolId = Number(process.env.VITEST_POOL_ID ?? '1');
const prepared = Number(process.env.HUB_TEST_DATABASES ?? '1');
if (!Number.isInteger(poolId) || poolId < 1) throw new Error(`Интеграционные тесты: непонятный номер воркера VITEST_POOL_ID=${process.env.VITEST_POOL_ID}`);
if (poolId > prepared)
  throw new Error(`Интеграционные тесты: воркеру ${poolId} не подготовлена база, global-setup.ts создал ${prepared}. Число воркеров задаёт maxWorkers проекта`);

const database = workerDatabase(poolId);
process.env.HUB_DB_NAME = database;
for (const name of ['DATABASE_URL_OWNER', 'DATABASE_URL_APP', 'DATABASE_URL_AUTH']) {
  const value = process.env[name];
  if (!value) continue;
  const url = new URL(value);
  url.pathname = `/${database}`;
  process.env[name] = url.toString();
}

// Сервер Typesense у воркера свой: тесты поиска удаляют все коллекции и ключи сервера перед каждым тестом.
const typesenseUrls = (process.env.TYPESENSE_TEST_URLS ?? '').split(',').filter(Boolean);
const typesenseUrl = typesenseUrls[poolId - 1];
if (typesenseUrl) process.env.TYPESENSE_TEST_URL = typesenseUrl;
