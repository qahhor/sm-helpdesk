import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { canRecordFullRun, cleanState, isGreen, markGreen, treeOf } from '../../scripts/full-run/green.mjs';
import { blockedPushes } from '../../scripts/git-hooks/pre-push.mjs';

// Ворота слияния без GitHub Actions (решение 0575, п. 19): полный зелёный прогон pnpm full ставит отметку на дерево
// коммита, хук pre-push не отправляет main без отметки. Отметка по дереву, а не по коммиту: слияние перемоткой и
// коммит слияния с тем же деревом проверять второй раз не нужно.

let repo = '';
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'full-run-gate-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'gate@example.test');
  git('config', 'user.name', 'gate');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

test('отметка ставится на дерево коммита и видна по любому коммиту с тем же деревом', () => {
  const tree = treeOf(repo, 'HEAD');
  expect(isGreen(repo, tree)).toBe(false);
  markGreen(repo, tree, { head: git('rev-parse', 'HEAD') });
  expect(isGreen(repo, tree)).toBe(true);
  // Пустой коммит (как коммит слияния без правок) с тем же деревом: отметка та же.
  git('commit', '-q', '--allow-empty', '-m', 'same tree');
  expect(isGreen(repo, treeOf(repo, 'HEAD'))).toBe(true);
  writeFileSync(join(repo, 'a.txt'), 'two\n');
  git('commit', '-q', '-am', 'two');
  expect(isGreen(repo, treeOf(repo, 'HEAD'))).toBe(false);
});

test('отметка лежит в общей папке git: её видят все рабочие копии (worktree)', () => {
  markGreen(repo, treeOf(repo, 'HEAD'), {});
  const other = join(repo, '..', `${repo.split(/[\\/]/).at(-1)}-wt`);
  git('worktree', 'add', '-q', other);
  try {
    expect(isGreen(other, treeOf(other, 'HEAD'))).toBe(true);
  } finally {
    git('worktree', 'remove', '--force', other);
  }
});

test('незакоммиченная правка или новый файл: прогон отметку не ставит', () => {
  expect(cleanState(repo)).toEqual({ clean: true, tree: treeOf(repo, 'HEAD') });
  writeFileSync(join(repo, 'a.txt'), 'changed\n');
  expect(cleanState(repo).clean).toBe(false);
  git('checkout', '--', 'a.txt');
  writeFileSync(join(repo, 'new.txt'), 'new\n');
  expect(cleanState(repo).clean).toBe(false);
});

const ZERO = '0'.repeat(40);

test('RDY1. Только полный прогон всех обязательных шагов на одном чистом дереве даёт отметку', () => {
  const start = cleanState(repo);
  const required = ['unit', 'integration'];
  const passed = required.map(id => ({ id, status: 'ok', code: 0 }));
  const run = (results = passed, after = start, partial = false) =>
    canRecordFullRun(start, after, partial, required, results);
  expect(run()).toBe(true);
  expect(run(passed, start, true)).toBe(false);
  expect(run(passed.slice(0, 1))).toBe(false);
  expect(run([passed[0]!, passed[0]!])).toBe(false);
  for (const status of ['skipped', 'failed', 'not-run']) {
    expect(run([passed[0]!, { id: 'integration', status, code: 0 }])).toBe(false);
  }
  expect(run([{ ...passed[0]!, code: 1 }, passed[1]!])).toBe(false);
  expect(run(passed, { ...start, clean: false })).toBe(false);
  expect(canRecordFullRun({ ...start, clean: false }, start, false, required, passed)).toBe(false);
  expect(run(passed, { ...start, tree: ZERO })).toBe(false);
  expect(isGreen(repo, start.tree)).toBe(false);
});
const line = (localRef: string, sha: string, remoteRef: string) => `${localRef} ${sha} ${remoteRef} ${ZERO}`;

test('хук: main без отметки не уходит, ветки сессий и удаление уходят', () => {
  const sha = 'a'.repeat(40);
  const green = new Set<string>();
  const check = (input: string) => blockedPushes(input, (rev) => green.has(rev));
  expect(check(line('refs/heads/main', sha, 'refs/heads/main'))).toEqual([{ ref: 'refs/heads/main', sha }]);
  // Отправка своей ветки в main удалённого репозитория тоже проверяется.
  expect(check(line('refs/heads/au2', sha, 'refs/heads/main'))).toHaveLength(1);
  expect(check(line('refs/heads/au2', sha, 'refs/heads/au2'))).toEqual([]);
  expect(check(line('(delete)', ZERO, 'refs/heads/main'))).toEqual([]);
  expect(check(line('refs/tags/v1.3.0', sha, 'refs/tags/v1.3.0'))).toEqual([]);
  green.add(sha);
  expect(check(line('refs/heads/main', sha, 'refs/heads/main'))).toEqual([]);
});

test('полный прогон: шаги прежних заданий CI на месте, браузерные тесты не пропускают test.only', () => {
  const list = execFileSync(process.execPath, ['scripts/full-run.mjs', '--list'], { encoding: 'utf8' });
  const ids = list.split('\n').filter(Boolean).map((row) => row.split(/\s+/)[0]);
  for (const id of ['install', 'typecheck', 'eslint', 'rules', 'unit', 'audit', 'secrets', 'integration', 'eval-ai', 'build', 'e2e', 'webkit', 'budget', 'image', 'lighthouse'])
    expect(ids, id).toContain(id);
  expect(list).toMatch(/^e2e .*pnpm test:e2e --forbid-only/m);
  for (const id of ['unit', 'integration', 'eval-ai', 'eval-kb']) {
    expect(list.split('\n').find(line => line.startsWith(id + ' ')), id).toContain('--allowOnly=false');
  }
  expect(list).toMatch(/^integration .*HUB_REQUIRE_TYPESENSE=1/m);
  for (const args of [['--only', 'integration'], ['--from', 'integration'], ['--skip', 'image']]) {
    const partial = execFileSync(process.execPath, ['scripts/full-run.mjs', '--list', ...args], { encoding: 'utf8' });
    expect(partial).not.toContain('HUB_REQUIRE_TYPESENSE=1');
  }
  expect(list).toMatch(/^audit .*pnpm audit --audit-level high/m);
  expect(list).toMatch(/^secrets .*gitleaks git/m);
  expect(list).toMatch(/^image .*node scripts\/checks\/image-smoke\.mjs/m);
});

test('выдаётся только архив успешного прогона коммита тега с неизменёнными файлами', async () => {
  const { prepareRelease } = await import('../../scripts/ops/release-check.mjs');
  const { makeManifest, proofHash } = await import('../../scripts/ops/release-manifest.mjs');
  const stamp = '2026-12-24T00-00-00';
  const migration = '0600_srch1_title_mask.sql';
  const tag = 'v2.1.0';
  const configs = ['compose.prod.yaml', 'Caddyfile', 'docker/kb-export/Caddyfile.gate'];
  mkdirSync(join(repo, 'docker/kb-export'), { recursive: true });
  mkdirSync(join(repo, 'drizzle'));
  writeFileSync(join(repo, 'drizzle', migration), 'select 1;\n');
  git('config', 'core.autocrlf', 'false');
  for (const file of configs) writeFileSync(join(repo, file), file + '\n');
  git('add', '.');
  git('commit', '-q', '-m', 'synthetic');
  const tree = treeOf(repo, 'HEAD');
  const commit = git('rev-parse', 'HEAD');
  git('tag', tag);
  git('update-ref', 'refs/remotes/origin/main', commit);
  const dir = join(repo, '.full-run', stamp, 'release');
  mkdirSync(join(dir, 'docker/kb-export'), { recursive: true });
  for (const file of configs) writeFileSync(join(dir, file), file + '\n');
  writeFileSync(join(dir, 'image.tar'), 'tested bytes');
  writeFileSync(join(dir, 'sbom.spdx.json'), JSON.stringify({ spdxVersion: 'SPDX-2.3', packages: [{ name: 'test' }] }));
  const identity = { commit, tree, migration, image: 'sha256:' + '5'.repeat(64), platform: 'linux/amd64' };
  const proof = await makeManifest(dir, identity);
  writeFileSync(join(dir, 'build.json'), JSON.stringify(proof));
  markGreen(repo, tree, {});
  await expect(prepareRelease(repo, tag)).rejects.toThrow('Нет привязанного образа');
  markGreen(repo, tree, { bundle: { commit, stamp, sha256: proofHash(dir) } });
  const output = await prepareRelease(repo, tag);
  expect(readFileSync(join(output, 'bundle/image.tar'), 'utf8')).toBe('tested bytes');
  expect(readFileSync(join(output, 'trusted.manifest'), 'utf8').trim().split('\n')).toHaveLength(6);
  expect(await prepareRelease(repo, tag)).toBe(output);
  writeFileSync(join(dir, 'image.tar'), 'substituted');
  await expect(prepareRelease(repo, tag)).rejects.toThrow('отличается');
  writeFileSync(join(dir, 'build.json'), '{}');
  await expect(prepareRelease(repo, tag)).rejects.toThrow('Изменена опись');
  git('commit', '-q', '--allow-empty', '-m', 'same tree');
  git('tag', 'v2.1.1');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  await expect(prepareRelease(repo, 'v2.1.1')).rejects.toThrow('Тег не соответствует');
}, 60_000);
