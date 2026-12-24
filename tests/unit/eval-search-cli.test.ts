import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { EvalQuery } from '../eval/score';

test('внешний каталог, 90 пустых строк без разметки, запрет перезаписи и безопасная проверка', () => {
  const root = mkdtempSync(join(tmpdir(), 'eval-search-'));
  const dir = join(root, 'set');
  const run = (command: string, path = dir) => spawnSync(process.execPath, ['scripts/eval/search.mjs', command, path], { encoding: 'utf8' });
  try {
    expect(run('init', 'tests/eval/search')).toMatchObject({ status: 1 });
    expect(run('init')).toMatchObject({ status: 0 });
    expect(run('init')).toMatchObject({ status: 1 });
    const path = join(dir, 'queries.json');
    const queries: EvalQuery[] = JSON.parse(readFileSync(path, 'utf8'));
    expect(queries).toHaveLength(90);
    expect(run('check').status).toBe(1);
    writeFileSync(join(dir, 'solutions.json'), JSON.stringify([{ ref: 'a', locale: 'ru', title: 'Т', what: 'Ч', steps: ['Ш'] }]));
    writeFileSync(path, JSON.stringify(queries.map(q => ({ ...q, query: 'Скрытый текст' }))));
    expect(run('check').status).toBe(1);
    writeFileSync(path, JSON.stringify(queries.map((q, i) => ({ ...q, query: 'Скрытый текст ' + i, expected: i % 2 ? 'a' : null }))));
    const valid = run('check');
    expect(valid.status).toBe(0);
    expect(valid.stdout).toContain('uz: с решением 15, без решения 15');
    expect(valid.stdout).not.toContain('Скрытый');
    writeFileSync(path, 'Скрытый текст');
    const bad = run('check');
    expect(bad.status).toBe(1);
    expect(bad.stderr + bad.stdout).not.toContain('Скрытый');
  } finally {
    rmSync(root, { recursive: true });
  }
}, 20000);
