// Правила головоломки "Сборка заказа" (план GAME1, шаг 4; решение 0460). Без React и без браузера: их проверяют
// модульные тесты, а экран игры (OrderSort.tsx) только рисует состояние.
//
// Уровень задаёт число видов товара: по четыре штуки каждого вида на полках вместимостью четыре и две пустые полки
// сверх того (уровень 1: 4 вида на 6 полках, уровень 2: 5 видов на 7 полках). Ход переносит верхние товары одного
// вида, пока помещаются, на пустую полку или на полку с тем же видом сверху. Собрано: на каждой непустой полке четыре
// товара одного вида.

/** Видов товара на уровне: индекс 0 - уровень 1. После последнего уровня новые заказы идут на нём же. */
export const LEVEL_KINDS = [4, 5] as const;
/** Больше всего видов товара (столько значков и подписей у игры). */
export const MAX_KINDS = 5;
export const CAPACITY = 4;
/** Пустых полок сверх числа видов. */
export const SPARE_SHELVES = 2;

/** Число видов товара на уровне (уровни с 1). */
export const kindsOf = (level: number): number => LEVEL_KINDS[Math.min(Math.max(level, 1), LEVEL_KINDS.length) - 1] as number;

/** Полки снизу вверх: последний элемент лежит сверху. Вид товара - число от 0 до числа видов - 1. */
export type Shelves = number[][];

/** Предел перебора при проверке решаемости: раскладка с двумя пустыми полками обычно решается задолго до него. */
const SEARCH_LIMIT = 60_000;

/** Ход с полки from на полку to или null, если так нельзя. Исходные полки не меняются. */
export function move(shelves: Shelves, from: number, to: number): Shelves | null {
  if (from === to) return null;
  const source = shelves[from];
  const target = shelves[to];
  if (!source || !target || source.length === 0 || target.length >= CAPACITY) return null;
  const kind = source[source.length - 1] as number;
  if (target.length > 0 && target[target.length - 1] !== kind) return null;
  const nextSource = source.slice();
  const nextTarget = target.slice();
  while (nextSource.length > 0 && nextSource[nextSource.length - 1] === kind && nextTarget.length < CAPACITY) nextTarget.push(nextSource.pop() as number);
  return shelves.map((shelf, index) => (index === from ? nextSource : index === to ? nextTarget : shelf));
}

/** На каждой непустой полке четыре товара одного вида. */
export function isSolved(shelves: Shelves): boolean {
  return shelves.every((shelf) => shelf.length === 0 || (shelf.length === CAPACITY && shelf.every((item) => item === shelf[0])));
}

/** Ключ состояния без учёта порядка полок: одинаковые раскладки с переставленными полками перебираются один раз. */
const keyOf = (shelves: Shelves) => shelves.map((shelf) => shelf.join('')).sort().join('|');

export type Transfer = { from: number; to: number };

/** За ход исчезает не больше одной одноцветной группы. Их число за вычетом числа видов
 * даёт нижнюю оценку остатка пути. Постоянное вычитаемое не влияет на порядок обхода. */
function groups(board: Shelves) {
  let count = 0;
  for (const row of board)
    for (let i = 0; i < row.length; i++) if (row[i] !== row[i - 1]) count++;
  return count;
}

/** A*: каждая подсказка сокращает кратчайший путь на один ход даже при новом поиске.
 * Корзины по оценке пути. За ход оценка либо та же, либо на единицу больше. */
export function findSolution(shelves: Shelves): Transfer[] | null {
  const seen = new Set<string>();
  type Node = { board: Shelves; path: Transfer[] };
  let stack: Node[] = [{ board: shelves, path: [] }];
  let later: Node[] = [];
  while ((stack.length || later.length) && seen.size < SEARCH_LIMIT) {
    if (!stack.length) {
      stack = later;
      later = [];
    }
    const { board, path } = stack.pop()!;
    if (isSolved(board)) return path;
    const key = keyOf(board);
    if (seen.has(key)) continue;
    seen.add(key);
    const count = groups(board);
    const empty = board.findIndex((row) => !row.length);
    for (let from = 0; from < board.length; from++)
      for (let to = 0; to < board.length; to++) {
        // Пустые полки равнозначны. Одноцветную стопку переставлять на пустую бесполезно.
        if (!board[to]?.length && (to !== empty || board[from]!.every((item) => item === board[from]![0]))) continue;
        const next = move(board, from, to);
        if (!next || seen.has(keyOf(next))) continue;
        const queue = groups(next) < count ? stack : later;
        queue.push({ board: next, path: [...path, { from, to }] });
      }
  }
  return null;
}

export const solvable = (shelves: Shelves) => findSolution(shelves) !== null;

/** Одна раскладка на календарный день, без запроса к серверу. */
export function dailyOrder(date: string): Shelves {
  let seed = Number(date.replaceAll('-', ''));
  return deal(MAX_KINDS, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
}

/** Новая раскладка уровня: перемешанные товары и две пустые полки. Не собрана и решаема. */
export function deal(kinds: number, random: () => number = Math.random): Shelves {
  for (;;) {
    const items = Array.from({ length: kinds * CAPACITY }, (_, index) => Math.floor(index / CAPACITY));
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [items[i], items[j]] = [items[j] as number, items[i] as number];
    }
    const shelves: Shelves = Array.from({ length: kinds + SPARE_SHELVES }, (_, index) => (index < kinds ? items.slice(index * CAPACITY, index * CAPACITY + CAPACITY) : []));
    if (!isSolved(shelves) && solvable(shelves)) return shelves;
  }
}

/** Раскладка из сохранённого значения или null, если она не подходит ни одному уровню игры. */
export function parseShelves(value: unknown): Shelves | null {
  if (!Array.isArray(value)) return null;
  const kinds = value.length - SPARE_SHELVES;
  if (!(LEVEL_KINDS as readonly number[]).includes(kinds)) return null;
  const counts = new Array<number>(kinds).fill(0);
  for (const shelf of value) {
    if (!Array.isArray(shelf) || shelf.length > CAPACITY) return null;
    for (const item of shelf) {
      if (!Number.isInteger(item) || item < 0 || item >= kinds) return null;
      counts[item as number] = (counts[item as number] as number) + 1;
    }
  }
  return counts.every((count) => count === CAPACITY) ? (value as Shelves) : null;
}

export type Game = { shelves: Shelves; moves: number; level: number; history: Shelves[] };
export const HISTORY_LIMIT = 120;

/** Совместимо с сохранениями до добавления отмены. Уровень определяется по самой доске. */
export function parseGame(value: unknown): Game | null {
  if (!value || typeof value !== 'object' || !('shelves' in value)) return null;
  const shelves = parseShelves(value.shelves);
  if (!shelves) return null;
  const level = LEVEL_KINDS.findIndex((kinds) => kinds + SPARE_SHELVES === shelves.length) + 1;
  const moves = 'moves' in value && typeof value.moves === 'number' && Number.isSafeInteger(value.moves) && value.moves > 0 ? value.moves : 0;
  const history = 'history' in value && Array.isArray(value.history) ? value.history.slice(-HISTORY_LIMIT).map(parseShelves) : [];
  return { shelves, level, moves, history: history.filter((row): row is Shelves => row?.length === shelves.length).slice(Math.max(0, history.length - moves)) };
}
