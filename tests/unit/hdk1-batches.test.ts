import { expect, test } from 'vitest';
import { inBatches } from '@/modules/hdk/discovery';

// HDK1 Б5 (решение 0513): ссылки llms-full.txt разрешаются пачками по пределу входа, без обрезки после 400.
test('inBatches делит список на пачки по size без потерь', () => {
  const items = Array.from({ length: 801 }, (_, ix) => ix + 1);
  const batches = inBatches(items, 400);
  expect(batches.map((b) => b.length)).toEqual([400, 400, 1]);
  expect(batches.flat()).toEqual(items);
  expect(inBatches([], 400)).toEqual([]);
});
