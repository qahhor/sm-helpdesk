// Повтор упавших браузерных тестов в pnpm full (решение 0572). Браузерные тесты по умолчанию идут на половине ядер
// (6 воркеров на 12 ядрах): так вдвое быстрее, но несколько тестов делят общее состояние (пределы входа, заглушку
// Telegram, флаг AI организации) и иногда падают только из-за соседа. Упавшие повторяются по одному воркеру; хвостовые
// проекты, которые Playwright не запустил из-за падения в основных, запускаются после повтора. Итог называет число
// прошедших повтором: это конфликт тестов, его чинят, а не терпят.

/** Проекты, которые зависят от основных (playwright.config.ts) и не идут, если в основных было падение. */
export const E2E_TAIL = ['site-search', 'ai', 'rules', 'wait-game'];

/** Строки упавших тестов в выводе репортёра list. @param {string} log @returns {string[]} */
export function failedE2eTests(log) {
  return log.split('\n').filter((line) => /^\s+(x|✘)\s+\d+ \[/.test(line));
}

/** Команды повтора по журналу первого прогона. @param {string} log @returns {string[][]} */
export function e2eRetry(log) {
  const commands = [['pnpm', 'test:e2e', '--last-failed', '--workers=1']];
  if (/^\s+\d+ did not run/m.test(log)) commands.push(['pnpm', 'test:e2e', '--no-deps', '--workers=1', ...E2E_TAIL.flatMap((name) => ['--project', name])]);
  return commands;
}
