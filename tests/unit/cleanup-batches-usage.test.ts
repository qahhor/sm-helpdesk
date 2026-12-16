import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Ночные очистки идут пачками через общую функцию ядра (решение 0516; сводка разбора модулей 2.3): ни одна не удаляет
// всё одной командой с возвратом строк в процесс. Правильность самих удалений проверяют интеграционные тесты модулей.

const CLEANUPS: [file: string, fn: string][] = [
  ['src/modules/hdc/rate-limit.ts', 'cleanupRateLimits'],
  ['src/modules/hdc/events.ts', 'cleanupDomainEvents'],
  ['src/modules/hdc/search/sync.ts', 'cleanupDroppedOutbox'],
  ['src/modules/hdc/audit.ts', 'cleanupAudit'],
  ['src/modules/hdh/core/inbound.ts', 'cleanupInbound'],
  ['src/modules/hdn/core/inbound.ts', 'cleanupInboundTx'],
  ['src/modules/hdn/core/outbox.ts', 'cleanupOutboxTx'],
  ['src/modules/hdn/core/notifications.ts', 'cleanupNotificationsTx'],
  // HDW1, М1: журнал срабатываний правил и журнал доставок вебхуков.
  ['src/modules/hdw/core/rules.ts', 'cleanupRuleRunsTx'],
  ['src/modules/hdw/core/deliveries.ts', 'cleanupDeliveriesTx'],
];

/** Тело функции верхнего уровня: от объявления до закрывающей скобки в начале строки. */
function bodyOf(file: string, fn: string): string {
  const source = readFileSync(file, 'utf8');
  const start = source.indexOf(`export async function ${fn}(`);
  if (start < 0) throw new Error(`${file}: нет функции ${fn}`);
  const end = source.indexOf('\n}', start);
  return source.slice(start, end);
}

test.each(CLEANUPS)('%s %s: очистка пачками через deleteInBatches, без возврата строк', (file, fn) => {
  const body = bodyOf(file, fn);
  expect(body).toContain('deleteInBatches(');
  expect(body).not.toMatch(/\.returning\(/);
});
