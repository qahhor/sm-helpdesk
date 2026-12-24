#!/usr/bin/env node
// Проверка образа портала, шаг image полного прогона (прежнее задание image в CI; решение 0575, п. 19).
// Образ собирается из рабочей копии, миграции загружаются из готового образа без сети, контейнер только для чтения
// запускается с обязательными переменными и отвечает на /api/health, процесс работает не от root. Значения
// переменных одноразовые: базы за адресами нет, /api/health её не читает. Контейнер удаляется в конце.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join, relative, resolve } from 'node:path';
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { inspectArchive } from '../ops/release-oci.mjs';
import { FILES, makeManifest } from '../ops/release-manifest.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const labels = (/** @type {string} */ runId) =>
  ['--label', 'hlpdsk.group=hlpdsk_tmp_grp', '--label', 'hlpdsk.project=smartup-hub', '--label', 'hlpdsk.environment=temp', '--label', `hlpdsk.run=${runId}`];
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
  const runId = randomUUID();
  const tag = `smartup-hub:checked-${runId}`;
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  const migration = readdirSync(join(root, 'drizzle')).filter((name) => name.endsWith('.sql')).sort().at(-1);
  const platform = process.env.HUB_RELEASE_PLATFORM || 'linux/amd64';
  if (!/^linux\/(amd64|arm64)$/.test(platform) || !migration) throw new Error('Неизвестная платформа или версия миграций');
  const dir = resolve(root, process.env.HUB_RELEASE_DIR || `.full-run/image-${runId}`);
  mkdirSync(join(root, '.full-run'), { recursive: true });
  mkdirSync(dir);
  const archive = join(dir, 'image.tar');
  step('Сборка единого образа с SBOM');
  execFileSync('docker', ['buildx', 'build', '--tag', tag, '--platform', platform, '--sbom=true',
    '--label', `org.opencontainers.image.revision=${commit}`, '--output', `type=oci,dest=${relative(root, archive)}`, '.'],
  { cwd: root, stdio: 'inherit' });
  const proof = inspectArchive(archive);
  if (proof.platform !== platform) throw new Error('Платформа OCI не совпадает');
  const { image } = proof;
  docker(['image', 'load', '--input', archive]);
  let passed = false;
  try {
    const loaded = docker(['image', 'inspect', '--format', '{{.Id}} {{.Os}}/{{.Architecture}}', tag]);
    if (loaded !== `${image} ${platform}`) throw new Error('Загруженный образ не соответствует OCI-архиву');
    step('Миграции загружаются из готового образа');
    docker(['run', '--rm', ...labels(runId), '--read-only', '--network', 'none', image, 'node', '--input-type=module', '-e', `
      const fs = await import('node:fs');
      for (const file of [
        'docs/brand/fonts/Montserrat/OFL.txt',
        'docs/brand/fonts/Montserrat/Montserrat_600SemiBold.ttf',
        'docs/brand/fonts/Montserrat/Montserrat_700Bold.ttf',
        'docs/brand/logo/smartup-logo-dark-bg.png',
        'src/ui/tokens.css',
      ]) if (!fs.statSync(file).size) throw Error(file);
      if (fs.existsSync('scripts/db/widget-demo.mjs')) process.exit(1);
      await import('./scripts/db/bootstrap.mjs');
      const { migrate, getRollbackPlans } = await import('./scripts/db/migrate.mjs');
      if (typeof migrate !== 'function' || !getRollbackPlans('pgboss', 47).trim()) process.exit(1);
    `]);
    await checkContainer(docker, image, runId);
    mkdirSync(join(dir, 'docker/kb-export'), { recursive: true });
    for (const name of FILES.slice(2)) copyFileSync(join(root, name), join(dir, name));
    writeFileSync(join(dir, 'sbom.spdx.json'), JSON.stringify(proof.sbom) + '\n', { flag: 'wx' });
    const manifest = await makeManifest(dir, { commit, tree, image, platform, migration });
    writeFileSync(join(dir, 'build.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    console.log(`Проверен ${image} (${platform}), комплект ${dir}`);
    passed = true;
  } finally {
    try {
      if (docker(['image', 'inspect', '--format', '{{.Id}}', tag]) === image) docker(['image', 'rm', tag]);
    } catch (error) {
      if (passed) throw error;
      console.error('Не удалось удалить временный образ', tag);
    }
  }
}

// Docker Desktop может выбрать разные динамические порты на Windows и в Linux.
// Передаём один явный порт. Если его успели занять, Docker откажет в запуске.
async function loopbackAddress() {
  const probe = createServer(socket => socket.destroy());
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  await once(probe, 'close');
  if (!address || typeof address === 'string') throw new Error('Нет свободного порта для проверки образа');
  return `127.0.0.1:${address.port}`;
}

/** @param {typeof docker} run @param {string} tag @param {string} runId */
export async function checkContainer(run, tag, runId) {
  step('Контейнер запускается и отвечает на /api/health');
  const address = await loopbackAddress();
  const id = run(['create', ...labels(runId), '--name', `hlpdsk_tmp_grp_smoke_${runId}`, '--publish', `${address}:3000`, '--read-only', '--tmpfs', '/tmp', ...ENV.flatMap((pair) => ['--env', pair]), tag]);
  const format = '{{.Id}} {{index .Config.Labels "hlpdsk.group"}} {{index .Config.Labels "hlpdsk.run"}}';
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Некорректный ID временного контейнера');
  const owns = () => run(['inspect', '--format', format, id]) === `${id} hlpdsk_tmp_grp ${runId}`;
  let owned;
  let passed = false;
  try {
    owned = owns();
    if (!owned) throw new Error(`Не подтверждён владелец временного контейнера ${id}`);
    if (tag.startsWith('sha256:') && run(['inspect', '--format', '{{.Image}}', id]) !== tag) {
      throw new Error('Контейнер использует другой образ');
    }
    run(['start', id]);
    if (run(['port', id, '3000/tcp']) !== address) throw new Error('Неожиданный адрес или порт временного контейнера');
    let healthy = false;
    for (let attempt = 0; attempt < 30 && !healthy; attempt++) {
      try {
        healthy = (await fetch(`http://${address}/api/health`, { signal: AbortSignal.timeout(2500), redirect: 'error' })).ok;
      } catch {
        // контейнер ещё не слушает порт
      }
      if (!healthy) await new Promise((done) => setTimeout(done, 1000));
    }
    if (!healthy) {
      console.error(run(['logs', id], { quiet: true }));
      throw new Error('контейнер не ответил на /api/health за 30 секунд');
    }
    console.log('ответил');

    step('Процесс в контейнере работает не от root');
    const uid = run(['exec', id, 'id', '-u']);
    if (uid !== '1001') throw new Error(`процесс работает от пользователя ${uid}, ожидался '1001'`);
    console.log('uid 1001');
    passed = true;
  } finally {
    try {
      // Если inspect прервался, повторно проверяем метки перед удалением.
      if (owned ?? owns()) run(['rm', '--force', id], { quiet: true });
      else console.error('Контейнер оставлен без подтверждения владельца', id);
    } catch (error) {
      if (passed) throw error;
      console.error('Не удалось проверить или удалить временный контейнер', id);
    }
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
