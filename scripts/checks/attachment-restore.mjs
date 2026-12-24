#!/usr/bin/env node
// Linux, Node из .node-version и утилиты age и age-keygen. Сети нет.
// Единственное место хранения тестового закрытого ключа и данных на диске - временный каталог.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runHistory } from '../ops/file-history.mjs';

const dir = mkdtempSync(join(tmpdir(), 'rdy1-age-'));
try {
  const identity = join(dir, 'test.key');
  execFileSync('age-keygen', ['-o', identity], { stdio: 'ignore' });
  const recipient = execFileSync('age-keygen', ['-y', identity], { encoding: 'utf8' }).trim();
  const vault = { FILES_VAULT_ACCOUNT: 'b'.repeat(32), FILES_VAULT_BUCKET: 'history-test',
    FILES_VAULT_ACCESS_KEY_ID: 'archive', FILES_VAULT_SECRET_ACCESS_KEY: 'archive-test' };
  const writer = { ...vault, FILES_SOURCE_ACCOUNT: 'a'.repeat(32), FILES_SOURCE_BUCKET: 'live-test',
    FILES_SOURCE_ACCESS_KEY_ID: 'live', FILES_SOURCE_SECRET_ACCESS_KEY: 'live-test', FILES_RECIPIENT: recipient };
  const operator = { ...vault, FILES_IDENTITY: identity };
  const scope = '0195522d-8bbc-7011-8312-6611aceb3c72';
  const id = '0195522d-8bbc-7011-8312-6611aceb3c73';
  const content = Buffer.from('Контрольное вложение RDY1');
  const path = (name, data) => {
    const file = join(dir, name);
    writeFileSync(file, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
    return file;
  };
  const entries = ['ticket', 'idea', 'kb'].map((kind, i) => ({
    kind, scope, id, key: [`files/${scope}/${id}`, `files/ideas/${scope}/${id}`, `files/kb/media/${id}`][i],
    mime: 'text/plain', size: content.length, sha256: null,
  }));
  const at = new Date().toISOString();
  const inventory = path('input', { at, lsn: '0/41', entries });
  assert.deepEqual(await runHistory(['validate', inventory], {}), { count: 3 });
  await assert.rejects(runHistory(['validate', path('invalid', { at })], {}));
  let live = true;
  const saved = new Map();
  const send = async (url, init) => {
    const key = new URL(url).pathname;
    if (key.startsWith('/live-test/')) {
      assert(live && init.method === 'GET');
      return new Response(content);
    }
    assert(key.startsWith('/history-test/'));
    if (init.method === 'PUT') {
      assert.equal(new Headers(init.headers).get('if-none-match'), '*');
      if (saved.has(key)) return new Response(null, { status: 412 });
      saved.set(key, Buffer.from(init.body));
    }
    return saved.has(key) ? new Response(saved.get(key)) : new Response(null, { status: 404 });
  };
  const tip = await runHistory(['capture', inventory, 'first'], writer, send);
  live = false;
  const ref = path('receipt', tip);
  assert.equal(await runHistory(['receipt-number', ref], {}), 1);
  await assert.rejects(runHistory(['receipt-number', inventory], {}));
  const report = await runHistory(['show', ref], vault, send);
  const database = { at, lsn: report.lsn, inventory: report.inventory };
  const confirmed = await runHistory(['reconcile', ref, inventory], vault, send);
  assert.deepEqual(confirmed, database);
  const proof = path('database', confirmed);
  assert.equal((await runHistory(['check', ref, proof], vault, send)).count, 3);
  const versions = report.entries.map(row => row.version);
  const grant = path('grant', { point: tip, tip, reviewedAt: at, database, scope, versions });
  const out = join(dir, 'isolated');
  assert.equal((await runHistory(['restore', grant, out], operator, send)).count, 3);
  assert.equal(statSync(out).mode & 0o777, 0o700);
  for (const version of versions) {
    assert(!saved.get('/history-test/versions/' + version + '.age').includes(content));
    assert.deepEqual(readFileSync(join(out, version)), content);
  }
  const wrong = join(dir, 'wrong.key');
  execFileSync('age-keygen', ['-o', wrong], { stdio: 'ignore' });
  await assert.rejects(runHistory(['restore', grant, join(dir, 'wrong')], { ...operator, FILES_IDENTITY: wrong }, send));
  await assert.rejects(runHistory(['restore', grant, out], operator, send));
  await runHistory(['deny', ref, versions[0]], vault, send);
  await assert.rejects(runHistory(['restore', grant, join(dir, 'after')], operator, send), /отозван/);
  console.log('RDY1. Проверены три типа, шифрование age, потеря источника, чужой ключ, повтор и отзыв');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
