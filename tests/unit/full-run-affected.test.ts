import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { selectAffected } from '../../scripts/full-run/affected.mjs';

// Режим "только затронутое" полного прогона (план W14, мера 7): выбор тестов по изменённым файлам. Режим сужает набор
// только там, где связь файла с тестами известна; иначе берётся весь набор шага.

const root = process.cwd();

test('правка модуля: тесты с базой выбираются по импортам, набор изоляции идёт всегда, браузерные не выбираются сами', () => {
  const plan = selectAffected(root, ['src/modules/hdk/api/articles.ts'], []);
  expect(plan.integration).toContain('src/modules/hdk/api/articles.ts');
  expect(plan.integration).toContain('tests/integration/isolation/registry.test.ts');
  expect(plan.e2e).toEqual([]);
  expect(plan.notes.join('\n')).toMatch(/--e2e/);
});

test.each(['drizzle/0001_init.sql', 'scripts/db/migrate.mjs', 'tests/integration/setup/each.ts', 'vitest.config.mts', 'pnpm-lock.yaml'])(
  'правка %s: тесты с базой идут целиком',
  (file) => {
    expect(selectAffected(root, [file], []).integration).toBe('all');
  },
);

test('правка файла браузерного теста: идёт этот файл', () => {
  const plan = selectAffected(root, ['tests/e2e/kb-list.spec.ts'], []);
  expect(plan.e2e).toEqual(['tests/e2e/kb-list.spec.ts']);
  expect(plan.integration).toEqual([]);
});

test('правка помощника браузерных тестов: идут файлы, которые его импортируют, прямо или через другой помощник', () => {
  const plan = selectAffected(root, ['tests/e2e/helpers/kb.ts'], []);
  expect(Array.isArray(plan.e2e) && plan.e2e.length).toBeGreaterThan(0);
  for (const spec of plan.e2e as string[]) {
    expect(spec).toMatch(/^tests\/e2e\/.*\.(spec|setup)\.ts$/);
    expect(existsSync(spec)).toBe(true);
  }
  expect((plan.e2e as string[]).some((spec) => readFileSync(spec, 'utf8').includes("'./helpers/kb'"))).toBe(true);
});

test.each(['playwright.config.ts', 'tests/e2e/global-setup.ts', 'tests/e2e/staff.setup.ts', 'scripts/dev-up.mjs'])(
  'правка %s: браузерные тесты идут целиком',
  (file) => {
    expect(selectAffected(root, [file], []).e2e).toBe('all');
  },
);

test('файлы из ключа --e2e добавляются к выбранным; удалённые файлы в выбор не попадают', () => {
  const plan = selectAffected(root, ['tests/e2e/gone.spec.ts', 'src/gone.ts'], ['tests/e2e/theme.spec.ts']);
  expect(plan.e2e).toEqual(['tests/e2e/theme.spec.ts']);
  expect(plan.integration).toEqual([]);
});

test('правка только документов: тесты не выбираются', () => {
  const plan = selectAffected(root, ['docs/archive/plans/W14-run-speed.md'], []);
  expect(plan.integration).toEqual([]);
  expect(plan.e2e).toEqual([]);
});
