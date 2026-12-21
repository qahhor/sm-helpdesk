import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import type { TestProject } from 'vitest/node';
import { bootstrap } from '../../../scripts/db/bootstrap.mjs';
import { migrate } from '../../../scripts/db/migrate.mjs';
import { temporaryDockerLabels } from './docker-labels';
import { workerDatabase } from './worker-database';

// Поднимает PostgreSQL в контейнере и готовит базу теми же сценариями, что и настоящие окружения.
// Адреса подключения передаются тестам через переменные окружения.
//
// Файлы идут параллельно (план W14): каждому воркеру своя база и свой сервер Typesense. Миграции применяются один раз,
// в базу hub; базы остальных воркеров создаются её копией. Имя базы воркер выбирает сам (worker-env.ts).
export default async function setup(project?: TestProject) {
  if (process.env.HUB_REQUIRE_TYPESENSE === '1' && process.env.TYPESENSE_TESTS === '0') {
    throw new Error('Для полного прогона нужен Typesense. Снимите TYPESENSE_TESTS=0.');
  }
  const workers = Math.max(1, project?.config.maxWorkers ?? 1);
  const image = process.env.PG_IMAGE ?? 'pgvector/pgvector:pg18';
  const secret = () => randomBytes(18).toString('hex');
  const superuserPassword = secret();

  // Настройки сервера строкой "имя=значение имя=значение" (PG_SETTINGS): замер проекта perf идёт с памятью как в
  // compose.prod.yaml, а не с настройками образа по умолчанию (shared_buffers 128 МБ).
  const settings = (process.env.PG_SETTINGS ?? '').split(/\s+/).filter(Boolean).flatMap((setting) => ['-c', setting]);
  const definition = new PostgreSqlContainer(image)
    .withLabels(temporaryDockerLabels)
    .withUsername('postgres')
    .withPassword(superuserPassword)
    .withDatabase('postgres');
  // Одноразовая исходная база для локальных проверок на медленном диске. Приёмник теста восстановления остаётся на диске.
  if (process.env.HUB_TEST_PG_TMPFS === '1') definition.withTmpFs({ '/var/lib/postgresql': 'rw,size=4g' });
  const container = await (settings.length > 0 ? definition.withCommand(['postgres', ...settings]).start() : definition.start());

  const address = `${container.getHost()}:${container.getMappedPort(5432)}`;
  const url = (user: string, password: string, database: string) =>
    `postgres://${user}:${password}@${address}/${database}`;

  Object.assign(process.env, {
    HUB_URL: 'http://localhost:3000',
    HUB_DOMAIN: 'localhost',
    HUB_DB_NAME: 'hub',
    DATABASE_URL_SUPERUSER: url('postgres', superuserPassword, 'postgres'),
    DATABASE_URL_OWNER: url('hub_owner', secret(), 'hub'),
    DATABASE_URL_APP: url('hub_app', secret(), 'hub'),
    DATABASE_URL_AUTH: url('hub_auth', secret(), 'hub'),
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    // Секрет токена виджета (план M6, решение 16).
    EMBED_TOKEN_SECRET: randomBytes(32).toString('hex'),
    // Письма в тестах складываются в память, наружу ничего не уходит.
    MAIL_TRANSPORT: 'none',
  });

  try {
    await bootstrap();
    await migrate();
    await disableTableAutovacuum(url('postgres', superuserPassword, 'hub'));
    await createWorkerDatabases(url('postgres', superuserPassword, 'postgres'), workers);
    const typesense = await startTypesense(workers);
    return async () => {
      try {
        await Promise.all(typesense.map((started) => started.stop()));
      } finally {
        await container.stop();
      }
    };
  } catch (error) {
    await container.stop();
    throw error;
  }
}

/**
 * Базы воркеров со второго: копия базы hub со всеми миграциями, схемой pg-boss и выключенным автовакуумом таблиц.
 * Копия идёт за доли секунды, миграции заняли бы секунды на каждую базу. Права на саму базу (bootstrap.mjs) копия
 * не переносит, они выдаются заново. В этот момент к hub никто не подключён: воркеры ещё не запущены.
 */
async function createWorkerDatabases(superuserUrl: string, workers: number): Promise<void> {
  process.env.HUB_TEST_DATABASES = String(workers);
  if (workers < 2) return;
  const client = new Client({ connectionString: superuserUrl });
  await client.connect();
  try {
    for (let poolId = 2; poolId <= workers; poolId++) {
      const name = workerDatabase(poolId);
      await client.query(`CREATE DATABASE ${name} TEMPLATE hub OWNER hub_owner`);
      await client.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
      await client.query(`GRANT CONNECT ON DATABASE ${name} TO hub_app, hub_auth`);
    }
  } finally {
    await client.end();
  }
}

/**
 * Фоновый сбор статистики выключен у таблиц портала (проверка качества, Q9): тесты планов запросов не должны зависеть
 * от того, успел ли он пройти между вставкой данных и EXPLAIN. Статистику тест собирает сам (analyzeAll в
 * helpers/db.ts). Выключено по таблицам, а не настройкой сервера: системный каталог должен чиститься, иначе тысячи
 * TRUNCATE между тестами раздувают pg_class до сотен мегабайт, и прогон замедляется в разы.
 */
async function disableTableAutovacuum(superuserUrl: string): Promise<void> {
  const client = new Client({ connectionString: superuserUrl });
  await client.connect();
  try {
    const tables = await client.query<{ name: string }>(
      `select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname in ('public', 'auth')`,
    );
    for (const { name } of tables.rows) await client.query(`alter table ${name} set (autovacuum_enabled = false)`);
  } finally {
    await client.end();
  }
}

/**
 * Typesense для договорных тестов поиска (план W6, задача 1): закреплённый образ 30.2, как в compose.prod.yaml.
 * TYPESENSE_IMAGE задаёт зеркало (mirror.gcr.io/typesense/typesense:30.2), TYPESENSE_TESTS=0 выключает. Образ не
 * скачался: тесты поиска на настоящем сервере пропускаются с причиной в TYPESENSE_TEST_SKIP, остальные идут.
 */
async function startTypesense(workers: number): Promise<StartedTestContainer[]> {
  for (const key of ['TYPESENSE_TEST_URL', 'TYPESENSE_TEST_URLS', 'TYPESENSE_TEST_MASTER_KEY', 'TYPESENSE_TEST_SKIP']) {
    delete process.env[key];
  }
  if (process.env.TYPESENSE_TESTS === '0') {
    process.env.TYPESENSE_TEST_SKIP = 'TYPESENSE_TESTS=0';
    console.warn('Тесты поиска на Typesense пропускаются: TYPESENSE_TESTS=0');
    return [];
  }
  const image = process.env.TYPESENSE_IMAGE ?? 'typesense/typesense:30.2@sha256:610f2d34b1f93d00762869da2c67736775e5798d19a2c8b91b014b8a0cc1e110';
  const masterKey = randomBytes(24).toString('hex');
  // Сервер на каждого воркера: тесты поиска очищают сервер целиком. Контейнеры стартуют одновременно.
  const start = () =>
    new GenericContainer(image)
      .withLabels(temporaryDockerLabels)
      .withCommand(['--data-dir', '/tmp', `--api-key=${masterKey}`, '--log-slow-searches-time-ms=-1', '--enable-search-logging=false', '--enable-access-logging=false'])
      .withExposedPorts(8108)
      .withWaitStrategy(Wait.forHttp('/health', 8108).forResponsePredicate((body) => body.includes('"ok":true')))
      .withStartupTimeout(120_000)
      .start();
  const results = await Promise.allSettled(Array.from({ length: workers }, start));
  const started = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) {
    // Часть серверов не поднялась: тесты поиска пропускаются у всех воркеров, а не у случайных.
    await Promise.all(started.map((container) => container.stop()));
    if (process.env.HUB_REQUIRE_TYPESENSE === '1') {
      throw new Error('Не все обязательные серверы Typesense запустились. Проверьте Docker и образ.');
    }
    const reason = failed.reason instanceof Error ? failed.reason.message.slice(0, 200) : 'ошибка';
    process.env.TYPESENSE_TEST_SKIP = `контейнер ${image} не запущен: ${reason}`;
    console.warn(`Тесты поиска на Typesense пропускаются: ${process.env.TYPESENSE_TEST_SKIP}`);
    return [];
  }
  const urls = started.map((container) => `http://${container.getHost()}:${container.getMappedPort(8108)}`);
  // Первый адрес читает воркер 1 и проекты с одним воркером, остальные выбирает worker-env.ts.
  process.env.TYPESENSE_TEST_URL = urls[0];
  process.env.TYPESENSE_TEST_URLS = urls.join(',');
  process.env.TYPESENSE_TEST_MASTER_KEY = masterKey;
  return started;
}
