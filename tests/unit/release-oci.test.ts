import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { inspectArchive, readOciProof } from '../../scripts/ops/release-oci.mjs';

function archive(wrongSubject = false, omit = false) {
  const files = new Map<string, Buffer>();
  const put = (value: unknown) => {
    const bytes = Buffer.from(JSON.stringify(value));
    const hex = createHash('sha256').update(bytes).digest('hex');
    files.set('blobs/sha256/' + hex, bytes);
    return { digest: 'sha256:' + hex, size: bytes.length };
  };
  const app = { ...put({ config: {} }), platform: { os: 'linux', architecture: 'amd64' } };
  const sbom = { spdxVersion: 'SPDX-2.3', packages: [{ name: 'next' }] };
  const statement = put({
    predicateType: 'https://spdx.dev/Document', predicate: sbom,
    subject: [{ digest: { sha256: wrongSubject ? 'a'.repeat(64) : app.digest.slice(7) } }],
  });
  const proof = { ...put({ layers: [{ ...statement, mediaType: 'application/vnd.in-toto+json' }] }),
    annotations: { 'vnd.docker.reference.digest': app.digest, 'vnd.docker.reference.type': 'attestation-manifest' } };
  const index = put({ manifests: omit ? [app] : [app, proof] });
  files.set('index.json', Buffer.from(JSON.stringify({ manifests: [index] })));
  return { read: (key: string) => files.get(key)!, files, id: index.digest, sbom, statement };
}

test('образ и перечень пакетов взяты из одного OCI-архива', () => {
  const a = archive();
  expect(readOciProof(a.read)).toEqual({ image: a.id, platform: 'linux/amd64', sbom: a.sbom });
});

test('аттестация не для этого образа, отсутствие списка или изменение байтов запрещают выпуск', () => {
  for (const a of [archive(true), archive(false, true)]) expect(() => readOciProof(a.read)).toThrow();
  const a = archive();
  a.files.set('blobs/sha256/' + a.statement.digest.slice(7), Buffer.from('{}'));
  expect(() => readOciProof(a.read)).toThrow();
});

test('архив читается по полному пути, в том числе с буквой диска Windows', () => {
  // GNU tar (Git Bash на Windows) читает "C:\..." как "узел:путь" и не открывает файл: полный прогон из Git Bash
  // падал на шаге образа (24.12.2026). Архив открывается по имени из своего каталога, это понимают и GNU tar, и bsdtar.
  const a = archive();
  const root = mkdtempSync(join(tmpdir(), 'hub-oci-'));
  for (const [name, bytes] of a.files) {
    mkdirSync(dirname(join(root, 'src', name)), { recursive: true });
    writeFileSync(join(root, 'src', name), bytes);
  }
  execFileSync('tar', ['-cf', '../image.tar', 'index.json', 'blobs'], { cwd: join(root, 'src') });
  expect(inspectArchive(join(root, 'image.tar'))).toEqual({ image: a.id, platform: 'linux/amd64', sbom: a.sbom });
});
