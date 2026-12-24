import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { readOciProof } from '../../scripts/ops/release-oci.mjs';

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
