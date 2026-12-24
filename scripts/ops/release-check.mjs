#!/usr/bin/env node
// node scripts/ops/release-check.mjs <тег>. Только выдача проверенного комплекта.
// Для одного выпуска переносим тот же архив, который прошёл проверку в pnpm full.
// Эталон передаётся отдельным доверенным каналом. Хранить SBOM не менее 90 суток.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isGreen, readGreen, treeOf } from '../full-run/green.mjs';
import { looseImages } from './image-digests.mjs';
import { FILES, RELEASE_TAG, transferManifest, verifyBuild, verifyManifest } from './release-manifest.mjs';
export { RELEASE_TAG };

const root = resolve(import.meta.dirname, '..', '..');

// Применяем scripts/ops/image-digests.mjs к файлам именно коммита выпуска.
export async function prepareRelease(repo, tag) {
  if (!RELEASE_TAG.test(tag)) throw new Error('Неверный тег');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const commit = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`);
  git('merge-base', '--is-ancestor', commit, 'origin/main');
  const tree = treeOf(repo, commit);
  if (!isGreen(repo, tree)) throw new Error('Нет успешного pnpm full для дерева тега');
  const { bundle } = readGreen(repo, tree);
  if (bundle.commit !== commit || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d$/.test(bundle.stamp)) {
    throw new Error('Тег не соответствует проверенной сборке');
  }
  const source = join(repo, '.full-run', bundle.stamp, 'release');
  const fileAtTag = (name) => execFileSync('git', ['show', `${commit}:${name}`], { cwd: repo });
  const loose = looseImages(fileAtTag('compose.prod.yaml').toString(), (name) => fileAtTag(name).toString());
  if (loose.length) throw new Error('Образы без digest: ' + loose.join(', '));
  const migration = git('ls-tree', '--name-only', `${commit}:drizzle`).split('\n').filter((name) => name.endsWith('.sql')).sort().at(-1);
  const proof = await verifyBuild(source, { commit, tree, migration, sha256: bundle.sha256 });
  for (const name of FILES.slice(2)) {
    if (createHash('sha256').update(fileAtTag(name)).digest('hex') !== proof.files[name]) {
      throw new Error(`Конфигурация отличается от тега: ${name}`);
    }
  }
  const base = join(repo, 'sbom');
  const target = join(base, tag);
  const reference = transferManifest(tag, proof);
  mkdirSync(base, { recursive: true });
  if (existsSync(target)) {
    if (readFileSync(join(target, 'trusted.manifest'), 'utf8') !== reference) throw new Error('Тег уже связан с другим комплектом');
    await verifyManifest(join(target, 'bundle'), proof, proof);
    return target;
  }
  const work = mkdtempSync(join(base, '.pending-'));
  try {
    const dir = join(work, 'bundle');
    mkdirSync(join(dir, 'docker/kb-export'), { recursive: true });
    for (const name of FILES) copyFileSync(join(source, name), join(dir, name));
    await verifyManifest(dir, proof, proof);
    writeFileSync(join(work, 'trusted.manifest'), reference, { mode: 0o600, flag: 'wx' });
    renameSync(work, target);
  } finally {
    if (existsSync(work)) rmSync(work, { recursive: true, force: true });
  }
  return target;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , tag] = process.argv;
    if (process.argv.length !== 3 || !RELEASE_TAG.test(tag)) throw new Error('Ожидается один тег выпуска вида v1.2.3');
    execFileSync('git', ['fetch', '--quiet', 'origin', 'main', `refs/tags/${tag}:refs/tags/${tag}`], { cwd: root });
    console.log('Проверенный комплект:', await prepareRelease(root, tag));
    console.log('Передайте bundle и trusted.manifest раздельно по docs/runbooks/launch.md, раздел 13.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
