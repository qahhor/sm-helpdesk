import { like } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { cleanupDroppedOutbox, cleanupRateLimits, deleteInBatches } from '@/modules/hdc/api';
import { rateLimits } from '@/modules/hdc/schema';
import { pools } from './helpers/db';
import { countTx } from './helpers/tx';

// Очистка пачками (план HDC1, шаг 3): каждая пачка своей транзакцией системы, в процесс возвращается только число.
// Одна долгая транзакция и перенос всех идентификаторов в память процесса больше не нужны.

const SYSTEM = { type: 'system', job: 'maintenance.cleanup' } as const;

const seed = async (prefix: string, n: number) =>
  pools.root.query(
    `insert into hdc_rate_limits (code, window_on, hits, expires_on) select $1 || g, now() - interval '10 days', 1, now() - interval '9 days' from generate_series(1, $2) g`,
    [prefix, n],
  );
const left = async (prefix: string) => Number((await pools.root.query(`select count(*) from hdc_rate_limits where code like $1`, [`${prefix}%`])).rows[0].count);

test('deleteInBatches: строки удаляются пачками, каждая пачка своей транзакцией, итог числом', async () => {
  await seed('test:hdc1b:a', 10);
  const { result, app } = await countTx(() => deleteInBatches(SYSTEM, { table: rateLimits, id: rateLimits.rateLimitId, where: like(rateLimits.code, 'test:hdc1b:a%') }, { batch: 4 }));
  expect(result).toBe(10);
  // 4 + 4 + 2: неполная пачка заканчивает очистку без лишнего запроса.
  expect(app).toBe(3);
  expect(await left('test:hdc1b:a')).toBe(0);
});

test('deleteInBatches: предел пачек за запуск, остаток уходит в следующую ночь', async () => {
  await seed('test:hdc1b:b', 10);
  expect(await deleteInBatches(SYSTEM, { table: rateLimits, id: rateLimits.rateLimitId, where: like(rateLimits.code, 'test:hdc1b:b%') }, { batch: 3, maxBatches: 2 })).toBe(6);
  expect(await left('test:hdc1b:b')).toBe(4);
});

test('deleteInBatches: удаляет только системный актор', async () => {
  await expect(
    deleteInBatches({ type: 'staff' } as never, { table: rateLimits, id: rateLimits.rateLimitId, where: like(rateLimits.code, 'test:hdc1b:x%') }),
  ).rejects.toThrow();
});

test('cleanupRateLimits: больше пачки удаляется целиком', async () => {
  await seed('test:hdc1b:c', 12_000);
  expect(await cleanupRateLimits()).toBeGreaterThanOrEqual(12_000);
  expect(await left('test:hdc1b:c')).toBe(0);
});

test('cleanupDroppedOutbox: удаляет только строки после пятого сбоя', async () => {
  await pools.root.query(
    `insert into hdc_search_outbox (entity_kind, entity_id, attempts) values ('ticket', 'hdc1b-dropped-1', 5), ('ticket', 'hdc1b-dropped-2', 5), ('ticket', 'hdc1b-live', 4)`,
  );
  expect(await cleanupDroppedOutbox(SYSTEM)).toBe(2);
  expect((await pools.root.query(`select entity_id from hdc_search_outbox where entity_id like 'hdc1b-%'`)).rows).toEqual([{ entity_id: 'hdc1b-live' }]);
});
