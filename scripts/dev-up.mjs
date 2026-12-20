// Запуск проекта одной командой: pnpm dev:up.
// 1. Создаёт .env из .env.example со случайными паролями. В существующий файл дописывает недостающие переменные.
// 2. Поднимает PostgreSQL (docker compose) и ждёт его готовности.
// 3. Создаёт роли и базу, применяет миграции, записывает ложные серверы Smartup для входа (только на localhost)
//    и настройки виджета сервера mock: ключи токена контекста и адрес демонстрационной страницы (pnpm dev:host).
// 4. Запускает приложение для разработки.
//
// С ключом --prepare выполняются только шаги 1-3: так базу готовят браузерные тесты.
// С ключом --env-only выполняется только шаг 1.
// С ключом --mocks-only только записываются ложные серверы Smartup, без файла .env и без Docker:
// так делает CI, где база и переменные окружения уже готовы.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bootstrap } from './db/bootstrap.mjs';
import { migrate } from './db/migrate.mjs';
import { prepareWidgetDemo } from './db/widget-demo.mjs';

const root = resolve(import.meta.dirname, '..');
const ENV_FILE = resolve(root, '.env');

// Секреты, которым мало случайной строки из букв и цифр.
/** @type {Record<string, () => string>} */
const GENERATORS = {
  // Ключ AES-256: ровно 32 байта в base64.
  ENCRYPTION_KEY: () => randomBytes(32).toString('base64'),
};

const PLACEHOLDER = /change-me-[a-z]+/g;
const escapeRegExp = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Git на Windows с core.autocrlf=true выдаёт файлы с переводом строки CRLF: без замены строки
// с "\r" на конце не узнаются, и в .env попадают заглушки change-me вместо секретов.
const toLf = (/** @type {string} */ text) => text.replace(/\r\n?/g, '\n');

/** Строки вида ИМЯ=значение, без комментариев. @param {string} text */
function entries(text) {
  /** @type {Map<string, string>} */
  const found = new Map();
  for (const line of toLf(text).split('\n')) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) found.set(/** @type {string} */ (match[1]), /** @type {string} */ (match[2]));
  }
  return found;
}

/**
 * Готовит файл окружения для разработки.
 * Файла нет: создаёт его из .env.example со случайными секретами.
 * Файл есть: дописывает переменные, которых в нём не хватает (их приносят новые вехи), заданные не трогает.
 * @param {{ envFile?: string; exampleFile?: string }} [opts]
 * @returns {boolean} true, если файл создан или дополнен
 */
export function ensureEnvFile(opts = {}) {
  const envFile = opts.envFile ?? ENV_FILE;
  const example = toLf(readFileSync(opts.exampleFile ?? resolve(root, '.env.example'), 'utf8'));
  /** @type {Map<string, string>} */
  const secrets = new Map();
  // Одинаковая заглушка в .env.example получает один и тот же пароль:
  // пароль суперпользователя стоит и в адресе подключения, и в настройке контейнера.
  const fill = (/** @type {string} */ name, /** @type {string} */ value) =>
    GENERATORS[name] && /change-me-[a-z]+/.test(value)
      ? GENERATORS[name]()
      : value.replace(PLACEHOLDER, (placeholder) => {
          if (!secrets.has(placeholder)) secrets.set(placeholder, randomBytes(18).toString('hex'));
          return /** @type {string} */ (secrets.get(placeholder));
        });

  if (!existsSync(envFile)) {
    let text = example
      .split('\n')
      .map((line) => {
        const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
        return match ? `${match[1]}=${fill(/** @type {string} */ (match[1]), /** @type {string} */ (match[2]))}` : line;
      })
      .join('\n');
    // Образ и порт базы, заданные в окружении, запоминаются: их читает docker compose.
    for (const name of ['PG_IMAGE', 'PG_PORT']) if (process.env[name]) text += `${name}=${process.env[name]}\n`;
    if (process.env.PG_PORT) text = text.replaceAll('@127.0.0.1:5432/', `@127.0.0.1:${process.env.PG_PORT}/`);
    writeFileSync(envFile, text, { mode: 0o600 });
    return true;
  }

  const current = toLf(readFileSync(envFile, 'utf8'));
  const have = entries(current);
  const wanted = entries(example);
  // Секрет, который уже задан в файле, берётся оттуда: новая строка с той же заглушкой должна с ним совпасть.
  for (const [name, template] of wanted) {
    const value = have.get(name);
    const placeholders = template.match(PLACEHOLDER);
    if (value === undefined || !placeholders || placeholders.length !== 1) continue;
    const [before, after] = template.split(/** @type {string} */ (placeholders[0]));
    const match = new RegExp(`^${escapeRegExp(before ?? '')}(.+)${escapeRegExp(after ?? '')}$`).exec(value);
    if (match) secrets.set(/** @type {string} */ (placeholders[0]), /** @type {string} */ (match[1]));
  }
  const missing = [...wanted].filter(([name]) => !have.has(name));
  if (missing.length === 0) return false;
  const added = missing.map(([name, value]) => `${name}=${fill(name, value)}`).join('\n');
  writeFileSync(envFile, `${current.replace(/\n*$/, '\n')}\n# Добавлено командой pnpm dev:up\n${added}\n`, { mode: 0o600 });
  return true;
}

/**
 * Записывает ложные серверы Smartup (scripts/mock-oidc.mjs) в реестр портала командой hub,
 * как это делает администратор с настоящим сервером. Только когда портал работает на localhost.
 */
export function registerMockServers() {
  const host = new URL(process.env.HUB_URL ?? 'http://localhost').hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') return false;
  execFileSync(process.execPath, [resolve(root, 'scripts/build-cli.mjs')], { cwd: root, stdio: 'ignore' });
  const servers = [
    ['mock', 'Ложный сервер (облако)', 'http://localhost:3190', ['--default', '--role-map', '{"director":"client_admin"}']],
    ['mock-dedicated', 'Ложный сервер (выделенный)', 'http://localhost:3191', []],
  ];
  for (const [code, name, url, extra] of servers)
    execFileSync(
      process.execPath,
      [resolve(root, 'dist/hub.mjs'), 'server:add', '--code', code, '--name', name, '--base-url', url, '--issuer', url, '--client-id', 'hub', ...extra],
      { cwd: root, stdio: 'ignore', env: { ...process.env, HUB_OAUTH_CLIENT_SECRET: 'mock-client-secret' } },
    );
  // Виджет (план M6, задача 9): сервер mock подписывает токен контекста ES256 и отдаёт ключи сам (режим jwks),
  // демонстрационная страница scripts/mock-smartup-host.mjs работает на своём адресе и записана в адреса встраивания.
  const widget = execFileSync(
    process.execPath,
    [resolve(root, 'dist/hub.mjs'), 'server:widget', '--code', 'mock', '--key-mode', 'jwks', '--jwks-url', 'http://localhost:3190/context-jwks.json', '--embed-origins', MOCK_HOST_ORIGIN],
    { cwd: root, encoding: 'utf8', env: process.env },
  );
  mockEmbedKey = /Ключ встраивания: ([0-9a-f]{32})/.exec(widget)?.[1] ?? null;
  return true;
}

/** Адрес демонстрационной страницы Smartup Web (scripts/mock-smartup-host.mjs): его можно встраивать виджетом. */
const MOCK_HOST_ORIGIN = 'http://127.0.0.1:3195';
/** Ключ встраивания сервера mock после registerMockServers: его печатает подсказка про pnpm dev:host. */
let mockEmbedKey = /** @type {string | null} */ (null);

function hostHint() {
  if (mockEmbedKey) console.log(`Виджет: pnpm dev:host, затем ${MOCK_HOST_ORIGIN}/?key=${mockEmbedKey}`);
}

// Для одноразовой базы из compose.tmp.yaml проверяем именно выданный Docker ID.
// При несовпадении не поднимаем обычный Compose и не начинаем настройку ролей.
function inspectTemporaryPostgres(/** @type {string} */ id) {
  const format = '{{.Id}} {{.Name}} {{index .Config.Labels "hlpdsk.group"}} {{.State.Health.Status}} {{range index .NetworkSettings.Ports "5432/tcp"}}{{.HostIp}}:{{.HostPort}}{{end}}';
  return execFileSync('docker', ['container', 'inspect', '--format', format, id], { cwd: root, encoding: 'utf8' }).trim();
}

export function verifyTemporaryPostgres(/** @type {Record<string, string | undefined>} */ env, inspect = inspectTemporaryPostgres) {
  const { HUB_TEMP_PG_ID: id, PG_PORT: port } = env;
  if (!id || !/^[a-f0-9]{64}$/.test(id) || !port || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535 || port === '5432') {
    throw new Error('Для временной базы нужны полный ID контейнера и отдельный PG_PORT');
  }
  const address = '127.0.0.1:' + port;
  for (const role of ['APP', 'AUTH', 'OWNER', 'SUPERUSER']) {
    const url = URL.parse(env['DATABASE_URL_' + role] ?? '');
    if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || url.host !== address || url.search) {
      throw new Error('Проверьте адрес временной базы в DATABASE_URL_' + role);
    }
  }
  if (inspect(id) !== `${id} /hlpdsk_tmp_grp_pg_${port} hlpdsk_tmp_grp healthy ${address}`) {
    throw new Error('Проверьте имя, группу, готовность и порт временного контейнера PostgreSQL');
  }
}

/** Поднимает базу, создаёт роли, применяет миграции и записывает ложные серверы Smartup. Повторный вызов безопасен. */
export async function prepareDatabase() {
  process.loadEnvFile(ENV_FILE);
  if (process.env.HUB_TEMP_PG_ID !== undefined) verifyTemporaryPostgres(process.env);
  else execFileSync('docker', ['compose', 'up', '--detach', '--wait'], { cwd: root, stdio: 'inherit' });
  await bootstrap();
  const { applied } = await migrate();
  if (registerMockServers()) await prepareWidgetDemo();
  return { applied };
}

if (import.meta.main && process.argv.includes('--mocks-only')) {
  if (!registerMockServers()) {
    console.error('Ложные серверы Smartup записываются, только когда HUB_URL на localhost');
    process.exit(1);
  }
  console.log('Ложные серверы Smartup записаны в реестр');
  hostHint();
  process.exit(0);
}

if (import.meta.main) {
  try {
    if (ensureEnvFile()) console.log('Файл .env готов: недостающие переменные получили случайные значения для разработки');
    if (process.argv.includes('--env-only')) process.exit(0);
    const { applied } = await prepareDatabase();
    console.log(applied > 0 ? `База готова, применено миграций: ${applied}` : 'База готова, новых миграций нет');
    hostHint();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  if (process.argv.includes('--prepare')) process.exit(0);
  // Фоновый процесс рядом с next dev (решение 0028): проверка вложений, обход загрузок, ночная очистка.
  execFileSync(process.execPath, [resolve(root, 'scripts/build-cli.mjs')], { cwd: root, stdio: 'ignore' });
  const worker = spawn(process.execPath, ['--env-file-if-exists=.env', resolve(root, 'dist/worker.mjs')], { cwd: root, stdio: 'inherit' });
  const dev = spawn(process.execPath, [resolve(root, 'scripts/next.mjs'), 'dev'], { cwd: root, stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () => {
      worker.kill(signal);
      dev.kill(signal);
    });
  dev.on('exit', (code) => {
    worker.kill('SIGTERM');
    process.exit(code ?? 0);
  });
}
