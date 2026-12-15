import { expect, test } from 'vitest';
import { readLimitedBytes } from '@/modules/hdc/util';

// Чтение тела запроса с пределом (план HDC1, шаг 7; разбор hdc К6): заявленная длина больше предела, поток больше
// предела без длины, пустое тело и тело в пределах.

const stream = (parts: number[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const size of parts) controller.enqueue(new Uint8Array(size).fill(1));
      controller.close();
    },
  });

test('тело в пределах читается целиком из нескольких кусков', async () => {
  const bytes = await readLimitedBytes(new Request('http://x/', { method: 'POST', body: stream([3, 4]), duplex: 'half' } as RequestInit), 10);
  expect(bytes?.byteLength).toBe(7);
});

test('ровно на пределе читается, на байт больше - нет', async () => {
  expect((await readLimitedBytes(new Response(new Uint8Array(10)), 10))?.byteLength).toBe(10);
  expect(await readLimitedBytes(new Response(new Uint8Array(11)), 10)).toBeNull();
});

test('заявленная длина больше предела: отказ без чтения тела', async () => {
  const response = new Response(stream([5]), { headers: { 'content-length': '1000' } });
  expect(await readLimitedBytes(response, 10)).toBeNull();
  expect(response.bodyUsed).toBe(false);
});

test('поток без заявленной длины больше предела: отказ', async () => {
  expect(await readLimitedBytes(new Response(stream([6, 6])), 10)).toBeNull();
});

test('пустое тело: пустой массив', async () => {
  expect((await readLimitedBytes(new Response(null), 10))?.byteLength).toBe(0);
});
