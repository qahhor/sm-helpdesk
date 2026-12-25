import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { TYPECHECK_HEAP_MB, withHeapLimit } from '../../scripts/heap.mjs';

// Проверка типов читает весь проект вместе с тестами: больше 6000 файлов, холодный проход занимает 4,3 ГБ кучи.
// Обычный предел V8 около 4 ГБ. Пока рядом лежал кеш tsconfig.tsbuildinfo, проход укладывался, а без кеша падал
// с "JavaScript heap out of memory": так упала сборка в полном прогоне 26.12.2026 (next build проверяет типы
// в отдельном процессе и кеш tsc не читает). Поэтому предел кучи задан явно всем трём местам, где идёт проверка:
// pnpm typecheck, pnpm check и pnpm build.

test('предел кучи добавляется к NODE_OPTIONS и не затирает заданный снаружи', () => {
  expect(TYPECHECK_HEAP_MB).toBeGreaterThanOrEqual(8192);
  expect(withHeapLimit(undefined)).toBe(`--max-old-space-size=${TYPECHECK_HEAP_MB}`);
  expect(withHeapLimit('')).toBe(`--max-old-space-size=${TYPECHECK_HEAP_MB}`);
  expect(withHeapLimit('--enable-source-maps')).toBe(`--enable-source-maps --max-old-space-size=${TYPECHECK_HEAP_MB}`);
  expect(withHeapLimit('--max-old-space-size=12288')).toBe('--max-old-space-size=12288');
  expect(withHeapLimit('--max_old_space_size=12288 --enable-source-maps')).toBe('--max_old_space_size=12288 --enable-source-maps');
});

test('pnpm typecheck и pnpm check запускают tsc через общий скрипт с пределом кучи', () => {
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts as Record<string, string>;
  expect(scripts.typecheck).toBe('node scripts/next.mjs typegen && node scripts/typecheck.mjs');

  const check = readFileSync('scripts/check.mjs', 'utf8');
  expect(check).toContain("args: ['scripts/typecheck.mjs']");
  expect(check).not.toMatch(/'tsc'/);

  const typecheck = readFileSync('scripts/typecheck.mjs', 'utf8');
  expect(typecheck).toContain('`--max-old-space-size=${TYPECHECK_HEAP_MB}`');
  expect(typecheck).toContain("'--noEmit'");
});

test('сборка передаёт предел кучи процессу проверки типов Next.js', () => {
  const next = readFileSync('scripts/next.mjs', 'utf8');
  const build = /if \(process\.argv\[2\] === 'build'\) \{[\s\S]*?\n\}/.exec(next)?.[0] ?? '';
  expect(build).toContain('process.env.NODE_OPTIONS = withHeapLimit(process.env.NODE_OPTIONS);');
  // Переменная задаётся до загрузки Next.js: дочерний процесс проверки типов наследует окружение.
  expect(next.indexOf('withHeapLimit(process.env.NODE_OPTIONS)')).toBeLessThan(next.indexOf("await import('next/dist/bin/next')"));
});
