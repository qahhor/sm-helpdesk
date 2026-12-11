import { expect, test } from 'vitest';
import { dbHealth, formatDbHealth } from '../../scripts/ops/db-health.mjs';
import { pools } from './helpers/db';

// Отчёт о здоровье базы (план DB1, задача DB1-4; решение 0333): только читает статистику, данных клиентов не выдаёт.

test('отчёт называет неиспользуемые индексы, мёртвые строки и долю HOT по таблицам, без значений из строк', async () => {
  const client = await pools.root.connect();
  try {
    const report = await dbHealth(client);
    expect(report.unusedIndexes.every((row) => typeof row.index === 'string' && row.index.length > 0)).toBe(true);
    // Уникальные индексы держат правило данных: в списке "не используется" их нет.
    expect(report.unusedIndexes.some((row) => /_(pk|u\d+)$/.test(row.index))).toBe(false);
    expect(report.tables.map((row) => row.table)).toEqual(expect.arrayContaining(['hdt_tickets', 'hdn_outbox']));
    for (const row of report.tables) {
      expect(row.deadPercent).toBeGreaterThanOrEqual(0);
      expect(row.hotPercent).toBeGreaterThanOrEqual(0);
    }
    const text = formatDbHealth(report);
    expect(text).toContain('Неиспользуемые индексы');
    expect(text).toContain('hdt_tickets');
  } finally {
    client.release();
  }
});
