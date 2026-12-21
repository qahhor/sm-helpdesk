import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
