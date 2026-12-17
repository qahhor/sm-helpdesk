import { expect, test } from 'vitest';
import { CAPACITY, dailyOrder, deal, findSolution, parseGame, isSolved, kindsOf, LEVEL_KINDS, move, type Shelves, solvable } from '@/ui/chat/wait-game/order-sort';

// Правила головоломки "Сборка заказа" (план GAME1, шаг 4; решение 0460): по четыре товара каждого вида и две пустые
// полки; уровень 1 - четыре вида, уровень 2 - пять. Ход переносит верхние товары одного вида, пока помещаются, на пустую полку или на тот же вид.

/** Повторяемый генератор чисел для раскладки (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('уровни: 4 вида, затем 5, после последнего уровня тот же', () => {
  expect(LEVEL_KINDS).toEqual([4, 5]);
  expect([kindsOf(1), kindsOf(2), kindsOf(3), kindsOf(0)]).toEqual([4, 5, 5, 4]);
});

test('раскладка: полок на две больше видов, каждого вида ровно по четыре, не собрана и решаема', () => {
  for (const kinds of LEVEL_KINDS)
    for (let seed = 1; seed <= 25; seed++) {
      const shelves = deal(kinds, seeded(seed));
      expect(shelves).toHaveLength(kinds + 2);
      expect(shelves.every((shelf) => shelf.length <= CAPACITY)).toBe(true);
      const counts = Array.from({ length: kinds }, (_, kind) => shelves.flat().filter((item) => item === kind).length);
      expect(counts).toEqual(Array(kinds).fill(CAPACITY));
      expect(isSolved(shelves)).toBe(false);
      expect(solvable(shelves)).toBe(true);
    }
});

test('ход: на пустую полку и на тот же вид можно, на другой вид и на полную нельзя, исходник не меняется', () => {
  const shelves: Shelves = [[0, 1], [2, 1], [3], [0, 0, 0, 2], [], []];
  expect(move(shelves, 0, 4)).toEqual([[0], [2, 1], [3], [0, 0, 0, 2], [1], []]);
  expect(move(shelves, 0, 1)).toEqual([[0], [2, 1, 1], [3], [0, 0, 0, 2], [], []]);
  expect(move(shelves, 0, 2)).toBeNull();
  expect(move([[0], [1, 1, 1, 1], [], [], [], []], 0, 1)).toBeNull();
  expect(move(shelves, 4, 0)).toBeNull();
  expect(move(shelves, 0, 0)).toBeNull();
  expect(shelves).toEqual([[0, 1], [2, 1], [3], [0, 0, 0, 2], [], []]);
});

test('ход переносит все верхние товары одного вида, пока есть место', () => {
  expect(move([[2, 1, 1, 1], [0, 1], [], [], [], []], 0, 1)).toEqual([[2, 1], [0, 1, 1, 1], [], [], [], []]);
  expect(move([[2, 1, 1, 1], [], [], [], [], []], 0, 1)).toEqual([[2], [1, 1, 1], [], [], [], []]);
});

test('собрано: на каждой непустой полке четыре товара одного вида', () => {
  expect(isSolved([[0, 0, 0, 0], [1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 3], [], []])).toBe(true);
  expect(isSolved([[0, 0, 0], [0], [1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 3], []])).toBe(false);
  expect(isSolved([[0, 0, 0, 1], [1, 1, 1, 0], [2, 2, 2, 2], [3, 3, 3, 3], [], []])).toBe(false);
});

test('решаемость: тупиковая раскладка без свободного места не решается', () => {
  expect(solvable([[0, 1, 2, 3], [1, 2, 3, 0], [2, 3, 0, 1], [3, 0, 1, 2], [], []])).toBe(true);
  expect(solvable([[0, 1, 0, 1], [1, 0, 1, 0], [2, 3, 2, 3], [3, 2, 3, 2]])).toBe(false);
});

test('подсказки ведут до цели без кругов, а в тупике предлагают отмену', () => {
  for (const kinds of LEVEL_KINDS)
    for (let seed = 1; seed <= 30; seed++) {
      let board = deal(kinds, seeded(seed));
      for (let i = 0; i < 60 && !isSolved(board); i++) {
        const step = findSolution(board)?.[0];
        if (!step) throw new Error('Нет подсказки');
        board = move(board, step.from, step.to)!;
      }
      expect(isSolved(board)).toBe(true);
    }
  expect(findSolution([[0, 1], [1, 0]])).toBeNull();
});

test('заказ дня одинаков на двух устройствах, решаем и меняется с датой', () => {
  const board = dailyOrder('2026-12-17');
  expect(board).toEqual(dailyOrder('2026-12-17'));
  expect(board).not.toEqual(dailyOrder('2026-12-18'));
  expect(solvable(board)).toBe(true);
});

test('восстанавливаются полки, история отмены и старые сохранения без истории', () => {
  const previous = deal(4, seeded(21));
  const shelves = move(previous, 0, 4)!;
  const saved = { level: 1, moves: 1, shelves };
  expect(parseGame({ ...saved, history: [previous] })).toMatchObject({ ...saved, history: [previous] });
  expect(parseGame(saved)?.history).toEqual([]);
  expect(parseGame({ ...saved, history: [null, [1], deal(5, seeded(22))] })?.history).toEqual([]);
  expect(parseGame(null)).toBeNull();
});
