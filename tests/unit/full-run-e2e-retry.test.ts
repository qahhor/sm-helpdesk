import { expect, test } from 'vitest';
import { e2eRetry, failedE2eTests } from '../../scripts/full-run/e2e-retry.mjs';

// Решение 0572: упавшие на шести воркерах браузерные тесты повторяются по одному, хвостовые проекты догоняются.

const LOG = [
  'Running 2087 tests using 6 workers',
  '  ok   1 [setup] › tests\\e2e\\staff.setup.ts:43:1 › сотрудники (7.3s)',
  '  x  273 [phone] › tests\\e2e\\invitations.spec.ts:26:1 › администратор приглашает коллегу (30.0s)',
  '  x  695 [desktop] › tests\\e2e\\agent-assistant-cmp1.spec.ts:40:1 › сводка переписки (5.1s)',
  '  11 failed',
  '  13 did not run',
  '  1062 passed (17.4m)',
].join('\n');

test('упавшие тесты берутся из строк репортёра list', () => {
  expect(failedE2eTests(LOG)).toHaveLength(2);
  expect(failedE2eTests('  ok 1 [desktop] › a.spec.ts:1:1 › тест (1s)')).toEqual([]);
});

test('повтор упавших по одному воркеру, затем хвостовые проекты без зависимостей, если они не запускались', () => {
  expect(e2eRetry(LOG)).toEqual([
    ['pnpm', 'test:e2e', '--last-failed', '--workers=1'],
    ['pnpm', 'test:e2e', '--no-deps', '--workers=1', '--project', 'site-search', '--project', 'ai', '--project', 'rules', '--project', 'wait-game'],
  ]);
  expect(e2eRetry('  2 failed\n  100 passed (5m)')).toEqual([['pnpm', 'test:e2e', '--last-failed', '--workers=1']]);
});
