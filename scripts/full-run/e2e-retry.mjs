// Повтор упавших браузерных тестов в pnpm full (решение 0572). Браузерные тесты по умолчанию идут на половине ядер
// (6 воркеров на 12 ядрах): так вдвое быстрее, но несколько тестов делят общее состояние (пределы входа, заглушку
// Telegram, флаг AI организации) и иногда падают только из-за соседа. Упавшие повторяются по одному воркеру; хвостовые
// проекты, которые Playwright не запустил из-за падения в основных, запускаются после повтора. Итог называет число
// прошедших повтором: это конфликт тестов, его чинят, а не терпят.

/** Основные проекты (playwright.config.ts): их упавшие тесты и повторяются. */
export const E2E_MAIN = ['phone', 'desktop', 'narrow', 'matrix'];

/** Проекты, которые зависят от основных (playwright.config.ts) и не идут, если в основных было падение. */
export const E2E_TAIL = ['site-search', 'ai', 'rules', 'wait-game', 'chat-inbox'];

/** Строки упавших тестов в выводе репортёра list. @param {string} log @returns {string[]} */
export function failedE2eTests(log) {
  return log.split('\n').filter((line) => /^\s+(x|✘)\s+\d+ \[/.test(line));
}

/** До старта тестов списка упавших ещё нет. @param {string} log */
export function serverStartTimedOut(log) {
  return !/^Running \d+ tests?\b/m.test(log) && /^Error: Timed out waiting \d+ms from config\.webServer\./m.test(log);
}

/** Команды повтора по журналу первого прогона. @param {string} log @param {string[][]} original @returns {string[][]} */
export function e2eRetry(log, original) {
  // Сохраняем --forbid-only полного прогона или выбор файлов в режиме --changed.
  if (serverStartTimedOut(log)) return original;
  // Незапущенные тесты Playwright тоже пишет в список упавших (.last-run.json). Они в хвостовых проектах, а те зависят
  // от основных: простой --last-failed запускал бы весь набор заново, по одному воркеру и на той же базе (план HO1, Д:
  // повтор шёл 53 минуты и добавил падения второго прохода). Поэтому повтор идёт только по основным проектам. Их
  // зависимость setup выполняется заново: действия со свежим входом (не старше 15 минут) иначе упали бы на старой сессии.
  if (!/^\s+\d+ did not run/m.test(log)) return [['pnpm', 'test:e2e', '--last-failed', '--workers=1']];
  const projects = (names) => names.flatMap((name) => ['--project', name]);
  return [
    ['pnpm', 'test:e2e', '--last-failed', '--workers=1', ...projects(E2E_MAIN)],
    ['pnpm', 'test:e2e', '--no-deps', '--workers=1', ...projects(E2E_TAIL)],
  ];
}
