import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';

// Реестр приёмки этапа 2 (веха KA, решения 1 и 2 плана; решение 0260; ТЗ 18.15 и 18.6). Каждая строка проверок
// изоляции K-I из таблицы 18.15 и каждый сценарий SK из 18.6 должны иметь действующий тест с меткой в названии теста
// или описания (test, it, describe). Файл разбирается деревом TypeScript: метка в комментарии или строке не
// засчитывается, пропущенный тест (skip, fixme, todo) тоже. Сценарий SK засчитывается и по имени браузерного теста
// kb-sk<n>.spec.ts. Новая строка ТЗ без теста не пройдёт pnpm test.
// Этап 3 (веха CA, решение 1 плана CA; решение 0314; ТЗ 19.20 и 19.12): то же для строк C-I из 19.20, а каждый
// сценарий SC имеет браузерный тест с меткой в названии в tests/e2e.

const TZ = readFileSync('docs/TZ.md', 'utf8');
const CALLEES = new Set(['test', 'it', 'describe']);
const SKIPPED = new Set(['skip', 'fixme', 'todo']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__screenshots__' ? [] : files(path);
    return /\.(?:ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Названия действующих тестов и описаний файла: первый строковый аргумент вызова test, it, describe и их цепочек. */
function titlesOf(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const chain = (node: ts.Expression): string[] =>
    ts.isIdentifier(node) ? [node.text] : ts.isPropertyAccessExpression(node) ? [...chain(node.expression), node.name.text] : ts.isCallExpression(node) ? chain(node.expression) : [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const names = chain(node.expression);
      const first = node.arguments[0];
      if (names.length > 0 && CALLEES.has(names[0]!) && !names.some((name) => SKIPPED.has(name)) && first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)))
        out.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

const TESTS = files('tests').map((path) => ({ path: path.replace(/\\/g, '/'), titles: titlesOf(path, readFileSync(path, 'utf8')) }));

const labelled = (label: string): string[] => TESTS.filter((file) => file.titles.some((title) => new RegExp(`${label}(?!\\d)`).test(title))).map((file) => file.path);

test('the TZ lists sixteen isolation rows K-I and eight scenarios SK', () => {
  const rows = [...TZ.matchAll(/^\| (K-I\d+) \|/gm)].map((m) => m[1]);
  expect(rows).toEqual(Array.from({ length: 16 }, (_, i) => `K-I${i + 1}`));
  const scenarios = [...TZ.matchAll(/^\*\*(SK\d+)\. /gm)].map((m) => m[1]);
  expect(scenarios).toEqual(Array.from({ length: 8 }, (_, i) => `SK${i + 1}`));
});

test('every isolation row K-I of 18.15 has a test with the label in its title', () => {
  const rows = [...TZ.matchAll(/^\| (K-I\d+) \|/gm)].map((m) => m[1]!);
  expect(rows.filter((row) => labelled(row).length === 0)).toEqual([]);
});

test('every scenario SK of 18.6 has a browser test: kb-sk<n>.spec.ts or the label in a title of tests/e2e', () => {
  const scenarios = [...TZ.matchAll(/^\*\*(SK\d+)\. /gm)].map((m) => m[1]!);
  const missing = scenarios.filter((sk) => {
    const n = sk.slice(2);
    const byName = TESTS.some((file) => file.path === `tests/e2e/kb-sk${n}.spec.ts`);
    return !byName && !labelled(sk).some((path) => path.startsWith('tests/e2e/'));
  });
  expect(missing).toEqual([]);
});

test('the TZ lists ten isolation rows C-I and seven scenarios SC', () => {
  const rows = [...TZ.matchAll(/^\| (C-I\d+) \|/gm)].map((m) => m[1]);
  expect(rows).toEqual(Array.from({ length: 10 }, (_, i) => `C-I${i + 1}`));
  const scenarios = [...TZ.matchAll(/^\*\*(SC\d+)\. /gm)].map((m) => m[1]);
  expect(scenarios).toEqual(Array.from({ length: 7 }, (_, i) => `SC${i + 1}`));
});

test('every isolation row C-I of 19.20 has a test with the label in its title', () => {
  const rows = [...TZ.matchAll(/^\| (C-I\d+) \|/gm)].map((m) => m[1]!);
  expect(rows.filter((row) => labelled(row).length === 0)).toEqual([]);
});

test('every scenario SC of 19.12 has a browser test with the label in a title of tests/e2e', () => {
  const scenarios = [...TZ.matchAll(/^\*\*(SC\d+)\. /gm)].map((m) => m[1]!);
  expect(scenarios.filter((sc) => !labelled(sc).some((path) => path.startsWith('tests/e2e/')))).toEqual([]);
});

test('a label in a comment or a string, and a skipped test do not count', () => {
  const sample = [
    `// K-I99 только комментарий`,
    `// test('K-I97: в комментарии', () => {});`,
    `const text = "test('K-I96: в строке')";`,
    `test('без метки', () => {});`,
    `test.skip('K-I95: пропущен', () => {});`,
    `test.fixme('K-I94: не готов', () => {});`,
    `test.describe.skip('K-I93: пропущен', () => {});`,
    `describe("K-I98: метка", () => {});`,
    `test.describe('K-I92: метка', () => {});`,
  ].join('\n');
  expect(titlesOf('sample.ts', sample)).toEqual(['без метки', 'K-I98: метка', 'K-I92: метка']);
});
