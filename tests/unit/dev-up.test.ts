import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { ensureEnvFile, verifyTemporaryPostgres } from '../../scripts/dev-up.mjs';

test('временная база для полного прогона требует своего контейнера и совпадения адресов всех ролей', () => {
  const id = 'a'.repeat(64);
  const url = 'postgres://127.0.0.1:55564/hub';
  const env = {
    HUB_TEMP_PG_ID: id, PG_PORT: '55564', DATABASE_URL_APP: url, DATABASE_URL_OWNER: url,
    DATABASE_URL_AUTH: url, DATABASE_URL_SUPERUSER: 'postgres://127.0.0.1:55564/postgres',
  };
  const healthy = `${id} /hlpdsk_tmp_grp_pg_55564 hlpdsk_tmp_grp healthy 127.0.0.1:55564`;
  expect(() => verifyTemporaryPostgres(env, () => healthy)).not.toThrow();
  for (const field of ['DATABASE_URL_APP', 'DATABASE_URL_AUTH', 'DATABASE_URL_OWNER', 'DATABASE_URL_SUPERUSER']) {
    expect(() => verifyTemporaryPostgres({ ...env, [field]: 'postgres://127.0.0.1:5432/hub' }, () => healthy)).toThrow(field);
  }
  for (const actual of [
    healthy.replace(id, 'b'.repeat(64)), healthy.replace('healthy', 'starting'), healthy.replace('_pg_55564', '_pg_55565'),
    healthy.replace(' hlpdsk_tmp_grp ', ' other '), healthy.replace(':55564', ':5432'),
  ]) {
    expect(() => verifyTemporaryPostgres(env, () => actual)).toThrow('контейнера');
  }
  expect(() => verifyTemporaryPostgres({ ...env, HUB_TEMP_PG_ID: '' }, () => healthy)).toThrow('ID');
});

const example = [
  '# пример',
  'DATABASE_URL_APP=postgres://hub_app:change-me-app@127.0.0.1:5432/hub',
  'POSTGRES_PASSWORD=change-me-superuser',
  'DATABASE_URL_SUPERUSER=postgres://postgres:change-me-superuser@127.0.0.1:5432/postgres',
  'BETTER_AUTH_SECRET=change-me-session',
  'ENCRYPTION_KEY=change-me-encryption',
  'MAIL_TRANSPORT=console',
  '',
].join('\n');

const read = (file: string) =>
  Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

function files() {
  const dir = mkdtempSync(join(tmpdir(), 'dev-up-'));
  const exampleFile = join(dir, '.env.example');
  writeFileSync(exampleFile, example);
  return { envFile: join(dir, '.env'), exampleFile };
}

test('новый файл окружения получает случайные секреты нужного вида', () => {
  const f = files();
  expect(ensureEnvFile(f)).toBe(true);
  const env = read(f.envFile);
  expect(env.BETTER_AUTH_SECRET).toMatch(/^[0-9a-f]{36,}$/);
  expect(Buffer.from(env.ENCRYPTION_KEY, 'base64')).toHaveLength(32);
  expect(readFileSync(f.envFile, 'utf8')).not.toContain('change-me');
  // Одна заглушка даёт один пароль: он стоит и в адресе, и в настройке контейнера.
  expect(env.DATABASE_URL_SUPERUSER).toContain(`:${env.POSTGRES_PASSWORD}@`);
});

test('в существующий файл дописываются только недостающие переменные', () => {
  const f = files();
  writeFileSync(f.envFile, 'DATABASE_URL_APP=postgres://hub_app:mine@127.0.0.1:5432/hub\nPOSTGRES_PASSWORD=mine-too\n');
  expect(ensureEnvFile(f)).toBe(true);
  const env = read(f.envFile);
  expect(env.DATABASE_URL_APP).toBe('postgres://hub_app:mine@127.0.0.1:5432/hub');
  expect(env.POSTGRES_PASSWORD).toBe('mine-too');
  expect(Buffer.from(env.ENCRYPTION_KEY, 'base64')).toHaveLength(32);
  expect(env.MAIL_TRANSPORT).toBe('console');
  // Пароль суперпользователя уже задан: адрес с ним собирается из заданного значения, а не из новой случайной строки.
  expect(env.DATABASE_URL_SUPERUSER).toContain(':mine-too@');
});

// Git на Windows с core.autocrlf=true выдаёт .env.example с переводом строки CRLF.
function crlfFiles() {
  const f = files();
  writeFileSync(f.exampleFile, example.replaceAll('\n', '\r\n'));
  return f;
}

test('пример с переводом строки CRLF тоже даёт случайные секреты', () => {
  const f = crlfFiles();
  expect(ensureEnvFile(f)).toBe(true);
  const text = readFileSync(f.envFile, 'utf8');
  expect(text).not.toContain('change-me');
  expect(text).not.toContain('\r');
  const env = read(f.envFile);
  expect(env.BETTER_AUTH_SECRET).toMatch(/^[0-9a-f]{36,}$/);
  expect(Buffer.from(env.ENCRYPTION_KEY, 'base64')).toHaveLength(32);
  expect(env.DATABASE_URL_SUPERUSER).toContain(`:${env.POSTGRES_PASSWORD}@`);
});

test('файл окружения с CRLF: дописываются только недостающие, заданные значения читаются без \\r', () => {
  const f = crlfFiles();
  writeFileSync(f.envFile, 'POSTGRES_PASSWORD=mine-too\r\nMAIL_TRANSPORT=file\r\n');
  expect(ensureEnvFile(f)).toBe(true);
  const text = readFileSync(f.envFile, 'utf8');
  expect(text.match(/^MAIL_TRANSPORT=/gm)).toHaveLength(1);
  expect(text).not.toContain('change-me');
  expect(text).toContain('DATABASE_URL_SUPERUSER=postgres://postgres:mine-too@127.0.0.1:5432/postgres');
  expect(ensureEnvFile(f)).toBe(false);
});

test('полный файл не меняется', () => {
  const f = files();
  ensureEnvFile(f);
  const before = readFileSync(f.envFile, 'utf8');
  expect(ensureEnvFile(f)).toBe(false);
  expect(readFileSync(f.envFile, 'utf8')).toBe(before);
});
