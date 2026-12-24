import { expect, test } from 'vitest';
import { prepareClock } from '../../scripts/load/srch1-clock.mjs';

test('монотонные слоты не опережают расписание, включая просроченный старт', async () => {
  const clock = await prepareClock(6, 50);
  try {
    const start = performance.now();
    clock.start(start);
    const slots = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
      await clock.wait(i);
      return performance.now() - start;
    }));
    slots.forEach((ms, i) => expect(ms).toBeGreaterThanOrEqual(i * 20));
    expect(slots).toEqual(slots.toSorted((a, b) => a - b));
    await clock.wait(0);
  } finally {
    await clock.close();
  }
});
