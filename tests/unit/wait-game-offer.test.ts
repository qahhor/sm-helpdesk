import { expect, test } from 'vitest';
import { offerDueAt, type WaitState } from '@/ui/chat/wait-game/offer';
import { CAPACITY, parseShelves } from '@/ui/chat/wait-game/order-sort';

// Когда предлагать игру (план GAME1, раздел 4; решение 0440): живой чат, последнее сообщение от клиента, Тез не
// готовит ответ, игра включена в настройках портала. Срок отсчитывается от сообщения клиента.

const base: NonNullable<WaitState> = {
  mode: 'live',
  status: 'new',
  aiAnswering: false,
  awaitingSince: '2026-12-12T10:00:00.000Z',
  waitGameAfter: 10,
};

test('срок предложения: сообщение клиента плюс порог настройки', () => {
  expect(offerDueAt(base)).toBe(Date.parse('2026-12-12T10:00:10.000Z'));
  expect(offerDueAt({ ...base, waitGameAfter: 30 })).toBe(Date.parse('2026-12-12T10:00:30.000Z'));
});

test('не предлагать: нет чата, обычный режим, закрыт, отвечает Тез, есть ответ, игра выключена', () => {
  expect(offerDueAt(null)).toBeNull();
  expect(offerDueAt({ ...base, mode: 'async' })).toBeNull();
  expect(offerDueAt({ ...base, status: 'closed' })).toBeNull();
  expect(offerDueAt({ ...base, aiAnswering: true })).toBeNull();
  expect(offerDueAt({ ...base, awaitingSince: null })).toBeNull();
  expect(offerDueAt({ ...base, waitGameAfter: null })).toBeNull();
  expect(offerDueAt({ ...base, awaitingSince: 'не дата' })).toBeNull();
});

test('сохранённая партия: принимается только раскладка этой игры', () => {
  const ok = [[0, 1, 2, 3], [1, 2, 3, 0], [2, 3, 0, 1], [3, 0, 1, 2], [], []];
  expect(parseShelves(ok)).toEqual(ok);
  expect(parseShelves(null)).toBeNull();
  expect(parseShelves(ok.slice(0, 5))).toBeNull();
  // Уровень 2: пять видов на семи полках.
  const level2 = [[0, 1, 2, 3], [4, 0, 1, 2], [3, 4, 0, 1], [2, 3, 4, 0], [1, 2, 3, 4], [], []];
  expect(parseShelves(level2)).toEqual(level2);
  expect(parseShelves([[0, 0, 0, 0, 0], [1, 2, 3], [1, 2, 3], [1, 2, 3], [1, 2, 3], []])).toBeNull();
  expect(parseShelves([[0, 1, 2, 9], [1, 2, 3, 0], [2, 3, 0, 1], [3, 0, 1, 2], [], []])).toBeNull();
  expect(parseShelves([[0, 0, 0, 0], [0, 0, 0, 0], [2, 2, 2, 2], [3, 3, 3, 3], [], []])).toBeNull();
  expect(CAPACITY).toBe(4);
});
