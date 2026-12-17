#!/usr/bin/env node
// Проверка образа портала, шаг image полного прогона (прежнее задание image в CI; решение 0575, п. 19).
// Образ собирается из рабочей копии, миграции загружаются из готового образа без сети, контейнер только для чтения
// запускается с обязательными переменными и отвечает на /api/health, процесс работает не от root. Значения
// переменных одноразовые: базы за адресами нет, /api/health её не читает. Контейнер удаляется в конце.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const tag = 'smartup-hub:full-run';
const name = `hub-full-run-${process.pid}`;
const docker = (/** @type {string[]} */ args, /** @type {{ quiet?: boolean }} */ opts = {}) =>
  execFileSync('docker', args, { cwd: root, encoding: 'utf8', stdio: opts.quiet ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'inherit'] }).trim();

const ENV = [
  'HUB_URL=http://localhost:3000',
  'HUB_DOMAIN=localhost',
  'DATABASE_URL_APP=postgres://hub_app:check-app@127.0.0.1:5432/hub',
  'DATABASE_URL_AUTH=postgres://hub_auth:check-auth@127.0.0.1:5432/hub',
  'BETTER_AUTH_SECRET=check-only-session-secret-0123456789abcdef',
  'ENCRYPTION_KEY=Y2ktb25seS1lbmNyeXB0aW9uLWtleS0zMmJ5dGVzISE=',
];

function step(/** @type {string} */ title) {
  console.log(`\n== ${title}`);
}

async function main() {
  step('Сборка образа');
  execFileSync('docker', ['build', '--tag', tag, '.'], { cwd: root, stdio: 'inherit' });

  step('Миграции загружаются из готового образа');
  docker(['run', '--rm', '--read-only', '--network', 'none', tag, 'node', '--input-type=module', '-e', "const { migrate } = await import('./scripts/db/migrate.mjs'); if (typeof migrate !== 'function') process.exit(1)"]);

  step('Контейнер запускается и отвечает на /api/health');
  docker(['run', '--detach', '--name', name, '--publish', '127.0.0.1::3000', '--read-only', '--tmpfs', '/tmp', ...ENV.flatMap((pair) => ['--env', pair]), tag]);
  try {
    const port = docker(['port', name, '3000/tcp']).split('\n')[0]?.split(':').at(-1);
    let healthy = false;
    for (let attempt = 0; attempt < 30 && !healthy; attempt++) {
      try {
        healthy = (await fetch(`http://127.0.0.1:${port}/api/health`)).ok;
      } catch {
        // контейнер ещё не слушает порт
      }
      if (!healthy) await new Promise((done) => setTimeout(done, 1000));
    }
    if (!healthy) {
      console.error(docker(['logs', name], { quiet: true }));
      throw new Error('контейнер не ответил на /api/health за 30 секунд');
    }
    console.log('ответил');

    step('Процесс в контейнере работает не от root');
    const uid = docker(['exec', name, 'id', '-u']);
    if (uid !== '1001') throw new Error(`процесс работает от пользователя ${uid}, ожидался '1001'`);
    console.log('uid 1001');
  } finally {
    docker(['rm', '--force', name], { quiet: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
