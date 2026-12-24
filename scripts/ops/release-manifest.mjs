// Локальная проверка до передачи комплекта. Эталон хранится у сборщика отдельно.
// Этот модуль не загружает образ, не применяет миграции и не выдаёт допуск к выпуску.
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
export const RELEASE_TAG = /^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$/;

export const FILES = ['image.tar', 'sbom.spdx.json', 'compose.prod.yaml', 'Caddyfile', 'docker/kb-export/Caddyfile.gate'];
const GIT_ID = /^[0-9a-f]{40}$/;

/** @typedef {{ tag?: string, commit: string, tree: string, image: string, platform: string, migration: string }} Identity */

/** @param {string} dir @param {Identity} identity */
export async function makeManifest(dir, identity) {
  const { tag, commit, tree, image, platform, migration } = identity;
  if ((tag !== undefined && !RELEASE_TAG.test(tag)) || !GIT_ID.test(commit) || !GIT_ID.test(tree) || !/^sha256:[0-9a-f]{64}$/.test(image)
    || !/^linux\/[a-z0-9_]+(?:\/[a-z0-9]+)?$/.test(platform) || !/^[0-9]{4}_[a-z0-9_]+\.sql$/.test(migration)) {
    throw new Error('Неверные сведения о сборке');
  }
  const files = {};
  for (const name of FILES) {
    const file = join(dir, name);
    const stat = lstatSync(file);
    if (!stat.isFile() || !stat.size) throw new Error(`Нет файла ${name}`);
    const digest = createHash('sha256');
    for await (const block of createReadStream(file)) digest.update(block);
    files[name] = digest.digest('hex');
  }
  const sbom = JSON.parse(readFileSync(join(dir, 'sbom.spdx.json'), 'utf8'));
  if (!/^SPDX-2\.[0-9]+$/.test(sbom.spdxVersion) || !Array.isArray(sbom.packages) || !sbom.packages.length) {
    throw new Error('В SBOM нет списка компонентов SPDX');
  }
  return { schema: 1, ...(tag === undefined ? {} : { tag }), commit, tree, image, platform, migration, files };
}

/** @param {string} dir @param {Identity} expected @param {unknown} trusted */
export async function verifyManifest(dir, expected, trusted) {
  const actual = await makeManifest(dir, expected);
  if (!isDeepStrictEqual(actual, trusted)) throw new Error('Состав выпуска отличается от эталона сборщика');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command, dir, identityFile, trustedFile] = process.argv;
  if (!dir || !identityFile || !['create', 'verify'].includes(command) || (command === 'verify' && !trustedFile)) {
    throw new Error('release-manifest.mjs create|verify каталог параметры.json [эталон.json]');
  }
  const expected = JSON.parse(readFileSync(identityFile, 'utf8'));
  if (command === 'create') console.log(JSON.stringify(await makeManifest(dir, expected), null, 2));
  else await verifyManifest(dir, expected, JSON.parse(readFileSync(trustedFile, 'utf8')));
}

/** Сумма описи в записи полного прогона защищает от подмены всего комплекта. */
export function proofHash(dir) {
  return createHash('sha256').update(readFileSync(join(dir, 'build.json'))).digest('hex');
}

/** Сверка в полном прогоне и перед передачей. Имя тега появляется только при выпуске. */
export async function verifyBuild(dir, { commit, tree, migration, sha256 }) {
  const bytes = readFileSync(join(dir, 'build.json'));
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Изменена опись прогона');
  const proof = JSON.parse(bytes.toString('utf8'));
  const { image, platform } = proof;
  await verifyManifest(dir, { image, platform, commit, tree, migration }, proof);
  return proof;
}

// Фиксированный порядок строк читается Bash без выполнения текста в качестве команд.
export function transferManifest(tag, proof) {
  if (!RELEASE_TAG.test(tag)) throw new Error('Неверный тег выпуска');
  return [
    ['RDY1', tag, proof.commit, proof.tree, proof.image, proof.platform, proof.migration].join(' '),
    ...FILES.map((file) => `${proof.files[file]}  ${file}`),
  ].join('\n') + '\n';
}
