import { expect, test } from 'vitest';
import { e2eRetry, failedE2eTests } from '../../scripts/full-run/e2e-retry.mjs';

// Решение 0572: упавшие на шести воркерах браузерные тесты повторяются по одному, хвостовые проекты догоняются.

const FULL = [['pnpm', 'test:e2e', '--forbid-only']];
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

test('тайм-аут запуска сервера до первого теста: повторяется весь набор с проверкой test.only', () => {
  const timeout = 'Error: Timed out waiting 60000ms from config.webServer.';
  expect(e2eRetry(`[WebServer] $ node scripts/start-standalone.mjs\r\n${timeout}\r\n`, FULL)).toEqual(FULL);
  const changed = [['pnpm', 'test:e2e', 'phone-flows.spec.ts']];
  expect(e2eRetry(timeout, changed)).toEqual(changed);
  // Похожая строка уже после старта тестов не должна заставить повторять успешные сценарии.
  expect(e2eRetry(`${LOG}\n${timeout}`, FULL)).toEqual(e2eRetry(LOG, FULL));
});

test('повтор упавших по одному воркеру, затем хвостовые проекты без зависимостей, если они не запускались', () => {
  // Незапущенные тесты хвостовых проектов Playwright тоже пишет в список упавших (.last-run.json), а хвостовые проекты
  // зависят от основных: без перечня основных проектов повтор шёл бы по всему набору заново (план HO1, Д). Вход (setup)
  // при этом выполняется заново: --no-deps у первой команды нет.
  expect(e2eRetry(LOG, FULL)).toEqual([
    ['pnpm', 'test:e2e', '--last-failed', '--workers=1', '--project', 'phone', '--project', 'desktop', '--project', 'narrow', '--project', 'matrix'],
    ['pnpm', 'test:e2e', '--no-deps', '--workers=1', '--project', 'site-search', '--project', 'ai', '--project', 'rules', '--project', 'wait-game', '--project', 'chat-inbox'],
  ]);
  expect(e2eRetry('  2 failed\n  100 passed (5m)', FULL)).toEqual([['pnpm', 'test:e2e', '--last-failed', '--workers=1']]);
});
