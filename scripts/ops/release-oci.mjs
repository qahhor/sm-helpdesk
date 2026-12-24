// Читаем только индекс и аттестации BuildKit. Слои приложения загружает Docker.
// Код берёт SBOM из проверяемого архива, независимо от имени локальной метки.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';

/** @param {(name: string) => Buffer} read */
export function readOciProof(read) {
  function blob(ref) {
    if (!/^sha256:[0-9a-f]{64}$/.test(ref?.digest)) throw new Error('Неверный digest OCI');
    const hex = ref.digest.slice(7);
    const bytes = read('blobs/sha256/' + hex);
    if (ref.size !== bytes.length || createHash('sha256').update(bytes).digest('hex') !== hex) {
      throw new Error('Нарушена целостность записи OCI');
    }
    return JSON.parse(bytes.toString('utf8'));
  }
  const roots = JSON.parse(read('index.json').toString('utf8')).manifests;
  if (roots.length !== 1) throw new Error('Нужен один индекс OCI');
  const { manifests } = blob(roots[0]);
  const images = manifests.filter((entry) => entry.platform?.os === 'linux');
  if (images.length !== 1) throw new Error('Нужна одна платформа Linux');
  const [app] = images;
  const { architecture, variant } = app.platform;
  if (!/^[a-z0-9_]+$/.test(architecture)) throw new Error('Неизвестная архитектура');
  const platform = ['linux', architecture, variant].filter(Boolean).join('/');
  const proofs = manifests.filter((entry) => entry.annotations?.['vnd.docker.reference.type'] === 'attestation-manifest'
    && entry.annotations['vnd.docker.reference.digest'] === app.digest);
  const documents = [];
  for (const proof of proofs) {
    for (const layer of blob(proof).layers) {
      if (layer.mediaType !== 'application/vnd.in-toto+json') continue;
      const doc = blob(layer);
      if (doc.predicateType !== 'https://spdx.dev/Document') continue;
      if (!doc.subject?.some((s) => 'sha256:' + s.digest?.sha256 === app.digest)) {
        throw new Error('SBOM другого образа');
      }
      documents.push(doc.predicate);
    }
  }
  if (documents.length !== 1 || !/^SPDX-2\.[0-9]+$/.test(documents[0]?.spdxVersion)
    || !Array.isArray(documents[0]?.packages) || !documents[0].packages.length) throw new Error('Нет однозначного SBOM');
  return { image: roots[0].digest, platform, sbom: documents[0] };
}

export function inspectArchive(archive) {
  // Архив открывается по имени из своего каталога: полный путь Windows с буквой диска GNU tar (Git Bash) читает как
  // "узел:путь" и файл не находит, bsdtar из System32 понимает оба вида.
  const file = resolve(archive);
  const cwd = dirname(file);
  return readOciProof((name) => execFileSync('tar', ['-xOf', basename(file), name], { cwd, maxBuffer: 128 * 1024 * 1024 }));
}
