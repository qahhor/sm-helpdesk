import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

// Один набор ключей на локальный проект и его постоянный том PostgreSQL.
const values = Object.fromEntries(
  ['POSTGRES_PASSWORD', 'HUB_OWNER_PASSWORD', 'HUB_APP_PASSWORD', 'HUB_AUTH_PASSWORD', 'BETTER_AUTH_SECRET', 'EMBED_TOKEN_SECRET']
    .map((name) => [name, randomBytes(32).toString('hex')]),
);
values.ENCRYPTION_KEY = randomBytes(32).toString('base64');
const file = new URL('../.env.smartuphub', import.meta.url);
try {
  writeFileSync(file, Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join(''), { flag: 'wx', mode: 0o600 });
  console.log('Создан файл .env.smartuphub для локального Docker.');
} catch (error) {
  if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
  console.log('Используется существующий .env.smartuphub.');
}
