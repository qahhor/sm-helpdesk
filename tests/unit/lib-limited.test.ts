import { expect, test } from 'vitest';
import { limited, mapLimited } from '@/lib/limited';

// План HDK2, М18 и М19: параллельные загрузки не занимают больше max соединений пула за раз.

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test('mapLimited держит не больше max задач сразу и сохраняет порядок результатов', async () => {
  let active = 0;
  let peak = 0;
  const out = await mapLimited([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    active += 1;
    peak = Math.max(peak, active);
    await tick();
    active -= 1;
    return n * 10;
  });
  expect(out).toEqual([10, 20, 30, 40, 50, 60, 70]);
  expect(peak).toBe(3);
});

test('limited: отказ одной задачи приходит её вызывающему, очередь идёт дальше', async () => {
  const run = limited(1);
  const failed = run(async () => {
    await tick();
    throw new Error('сбой');
  });
  const next = run(async () => 'дальше');
  await expect(failed).rejects.toThrow('сбой');
  await expect(next).resolves.toBe('дальше');
});
