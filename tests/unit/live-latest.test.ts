import { expect, test } from 'vitest';
import { latestOnly } from '@/ui/realtime/latest';

// Упорядочивание ответов (проверка 07.12.2026): два запроса состояния подряд, ранний ответ пришёл позже. Экран
// принимает только ответ самого позднего запроса.

test('принимается ответ только самого позднего запроса', () => {
  const order = latestOnly();
  const first = order.begin();
  expect(order.current(first)).toBe(true);
  const second = order.begin();
  // Ответ первого запроса пришёл после начала второго: устарел.
  expect(order.current(first)).toBe(false);
  expect(order.current(second)).toBe(true);
});

test('ответы пришли в обратном порядке: поздний запрос показан, ранний отброшен', async () => {
  const order = latestOnly();
  const shown: string[] = [];
  const load = (value: string, ms: number) => {
    const token = order.begin();
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        if (order.current(token)) shown.push(value);
        resolve();
      }, ms),
    );
  };
  await Promise.all([load('старое', 30), load('свежее', 5)]);
  expect(shown).toEqual(['свежее']);
});

test('у каждого экрана свой счётчик', () => {
  const a = latestOnly();
  const b = latestOnly();
  const token = a.begin();
  b.begin();
  b.begin();
  expect(a.current(token)).toBe(true);
});
