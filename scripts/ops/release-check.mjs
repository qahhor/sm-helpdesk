#!/usr/bin/env node
// Проверка выпуска перед выкладкой (решение 0575, п. 19): то, что делало задание verify в .github/workflows/deploy.yml
// до отказа от GitHub Actions. Запускает человек на своей машине в клоне репозитория, затем выкладывает вручную
// сценарием scripts/ops/deploy.sh по docs/runbooks/launch.md, раздел 13.
//
//   node scripts/ops/release-check.mjs <тег>             все проверки и SBOM в sbom/
//   node scripts/ops/release-check.mjs <тег> --no-sbom   без SBOM (повторная проверка того же тега)
//
// Проверки: тег вида v1.2.3, коммит тега есть в origin/main, для дерева коммита тега есть отметка зелёного полного
// прогона (scripts/full-run/green.mjs), образы закреплены по digest (scripts/ops/image-digests.mjs). SBOM образа портала
// (план AU2, И3-8; вопрос 4): без подписи и без реестра, файл sbom/smartup-hub-<тег>.sbom.spdx.json хранится 90 дней
// вместе с записью о выпуске. На сервер сценарий не ходит.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isGreen, treeOf } from '../full-run/green.mjs';

/** Тег выпуска, как в прежнем deploy.yml. */
export const RELEASE_TAG = /^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$/;

const root = resolve(import.meta.dirname, '..', '..');
const run = (/** @type {string} */ command, /** @type {string[]} */ args) => execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

function check(/** @type {string} */ title, /** @type {() => void} */ body) {
  process.stdout.write(`${title}: `);
  body();
  console.log('да');
}

function main(/** @type {string[]} */ argv) {
  const tag = argv[0] ?? '';
  const sbom = !argv.includes('--no-sbom');
  if (!RELEASE_TAG.test(tag)) throw new Error(`Тег выпуска должен быть вида v1.2.3: '${tag}'`);
  run('git', ['fetch', '--quiet', 'origin', 'main', `refs/tags/${tag}:refs/tags/${tag}`]);
  const commit = run('git', ['rev-parse', `${tag}^{commit}`]);
  console.log(`Выпуск ${tag}, коммит ${commit.slice(0, 12)}`);

  check('Коммит тега есть в origin/main', () => {
    run('git', ['merge-base', '--is-ancestor', commit, 'origin/main']);
  });
  check('Полный прогон зелёный для дерева коммита (pnpm full)', () => {
    if (!isGreen(root, treeOf(root, commit))) throw new Error(`нет отметки зелёного полного прогона для ${tag}: pnpm full на коммите тега`);
  });
  check('Образы закреплены по digest', () => {
    run(process.execPath, ['scripts/ops/image-digests.mjs']);
  });
  if (!sbom) return;

  // Свидетельства сборки пишет только сборщик docker-container. Выгрузка в tar, из неё берётся только SBOM.
  console.log('SBOM образа портала: сборка');
  const work = mkdtempSync(join(tmpdir(), 'release-sbom-'));
  const source = join(work, 'src');
  try {
    run('git', ['worktree', 'add', '--detach', '--quiet', source, commit]);
    try {
      try {
        run('docker', ['buildx', 'inspect', 'sbom']);
      } catch {
        run('docker', ['buildx', 'create', '--name', 'sbom', '--driver', 'docker-container']);
      }
      execFileSync('docker', ['buildx', 'build', '--builder', 'sbom', '--sbom=true', '--output', `type=tar,dest=${join(work, 'image.tar')}`, '.'], { cwd: source, stdio: 'inherit' });
      run('tar', ['-xf', join(work, 'image.tar'), '-C', work, 'sbom.spdx.json']);
      mkdirSync(resolve(root, 'sbom'), { recursive: true });
      const target = resolve(root, 'sbom', `smartup-hub-${tag}.sbom.spdx.json`);
      renameSync(join(work, 'sbom.spdx.json'), target);
      console.log(`SBOM: ${target}`);
    } finally {
      run('git', ['worktree', 'remove', '--force', source]);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
    console.log('Проверка выпуска пройдена. Выкладка: docs/runbooks/launch.md, раздел 13.');
  } catch (error) {
    console.error(`\n${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
