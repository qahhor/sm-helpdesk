import { describe, expect, test } from 'vitest';
import { city, routeCost, routePlan } from '@/ui/chat/wait-game/route';
import { deck, flip, isPair, memoryWon, validPairs } from '@/ui/chat/wait-game/pairs';
import { buy, catalog, earn, initialStore, restoreStore, toggle } from '@/ui/chat/wait-game/store';
import { depot, directions, cleared, push, solveDepot } from '@/ui/chat/wait-game/depot';
import { prices, basket, priceHint, targetChoices } from '@/ui/chat/wait-game/numbers';

describe('Маршрут доставки', () => {
  test('план заезжает во все точки и даёт кратчайший путь от склада', () => {
    for (const stops of city) {
      expect(new Set(stops).size).toBe(stops.length);
      const plan = routePlan(stops, []);
      expect(new Set(plan)).toEqual(new Set(stops.slice(1)));
      expect(routeCost([0, 7, 13])).toBe(3);
      const optimal = routeCost([stops[0]!, ...plan]);
      for (const first of stops.slice(1)) {
        const other = routePlan(stops, [first]);
        expect(other[0]).toBe(first);
        expect(routeCost([stops[0]!, ...other])).toBeGreaterThanOrEqual(optimal);
      }
    }
    expect(routeCost([0, ...routePlan([0, 5, 1, 3], [])])).toBe(5);
  });
});

describe('Память склада', () => {
  test('по две карточки товара, нельзя открыть совпадающую карточку дважды или третью до закрытия пары', () => {
    for (const size of [6, 8]) {
      const cards = deck(size);
      const game = { cards, found: [], open: [0], moves: 0 };
      expect(validPairs(game)).toBe(true);
      expect(validPairs({ ...game, found: [0] })).toBe(false);
      expect(validPairs({ ...game, open: [0, 0] })).toBe(false);
      for (let i = 0; i < size; i++) expect(cards.filter((v) => v === i)).toHaveLength(2);
    }
    const start = { cards: [0, 1, 0, 1], found: [], open: [], moves: 0 };
    const first = flip(start, 0);
    expect(flip(first, 0)).toBe(first);
    const missed = flip(first, 1);
    expect(isPair(missed)).toBe(false);
    expect(flip(missed, 3)).toBe(missed);
    const paired = flip(first, 2);
    expect(flip(paired, 0)).toBe(paired);
    expect(memoryWon(paired)).toBe(false);
    const final = flip(flip(paired, 3), 1);
    expect(memoryWon(final)).toBe(true);
    expect(final.moves).toBe(2);
  });
});

describe('Мой магазин', () => {
  test('сохранение, покупка за монеты и бесплатная смена обстановки', () => {
    const start = initialStore();
    expect(buy(start, catalog.length - 1)).toBe(start);
    const stocked = buy(start, 0);
    expect(stocked.coins).toBe(start.coins - catalog[0]!);
    expect(buy(stocked, 0)).toBe(stocked);
    const hidden = toggle(stocked, 0);
    expect(hidden.shown).toEqual([]);
    expect(toggle(hidden, 0)).toEqual(stocked);
    expect(toggle(stocked, 1)).toBe(stocked);
    expect(restoreStore(JSON.parse(JSON.stringify(hidden)))).toEqual(hidden);
    expect(restoreStore({ coins: -5 })).toEqual(start);
    expect(earn(stocked).coins).toBe(stocked.coins + 5);
    expect(buy(stocked, -1)).toBe(stocked);
  });
});

describe('Складской лабиринт', () => {
  test('ящики не проходят сквозь стены и друг друга, все склады проходимы', () => {
    for (const floor of depot) {
      let state = floor.start;
      const path = solveDepot(floor, state);
      expect(path?.length).toBeGreaterThan(0);
      for (const step of path!) {
        state = push(floor, state, step)!;
        expect(new Set([state.player, ...state.boxes]).size).toBe(state.boxes.length + 1);
        expect(state.boxes.some((cell) => floor.walls.includes(cell))).toBe(false);
      }
      expect(cleared(floor, state)).toBe(true);
    }
    const floor = depot[0]!;
    expect(push(floor, { player: 7, boxes: [8, 9] }, directions.right)).toBeNull();
    expect(push(floor, { player: 7, boxes: [8] }, directions.left)).toBeNull();
    expect(solveDepot(floor, { player: 14, boxes: [7] })).toBeNull();
  });
});

describe('Мастер цифр', () => {
  test('новые чеки имеют единственную точную комбинацию и подсказка сохраняет выбранные подходящие товары', () => {
    for (let i = 0; i < 120; i++) {
      const round = prices(i % 3);
      const answers = targetChoices(round);
      expect(answers).toHaveLength(1);
      const answer = answers[0]!;
      expect(answer.length).toBe(2 + i % 3);
      expect(basket(round, answer)).toBe(round.target);
      expect(priceHint(round, answer.slice(1))).toBe(answer[0]);
      const wrong = round.items.findIndex((_, index) => !answer.includes(index));
      expect(priceHint(round, [...answer.slice(1), wrong])).toBe(wrong);
      expect(new Set(round.items).size).toBe(round.items.length);
    }
  });
});
