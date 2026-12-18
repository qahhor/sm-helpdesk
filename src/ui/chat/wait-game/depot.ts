// Карта 6 на 6. # - стена, @ - кладовщик, $ - ящик, . - место для ящика.
export type Position = { player: number; boxes: number[] };
type Floor = { start: Position; walls: number[]; goals: number[] };
export const directions = { up: -6, down: 6, left: -1, right: 1 } as const;
export type Direction = (typeof directions)[keyof typeof directions];

function map(rows: string[]): Floor {
  const cells = rows.join('');
  const positions = (sign: string) => Array.from(cells, (c, i) => c === sign ? i : -1).filter((i) => i !== -1);
  return { walls: positions('#'), goals: positions('.'), start: { player: cells.indexOf('@'), boxes: positions('$') } };
}

export const depot: Floor[] = [
  map(['######', '#  . #', '#  $ #', '# @  #', '#    #', '######']),
  map(['######', '# .  #', '# $  #', '#  $ #', '#.  @#', '######']),
  map(['######', '#  . #', '# $  #', '#. $ #', '# # @#', '######']),
  map(['######', '#   .#', '# $  #', '#  # #', '#@ $.#', '######']),
  map(['######', '#.  .#', '# $  #', '#  $ #', '# @  #', '######']),
  map(['######', '# . .#', '# $ #', '#  $ #', '#@ . #', '######']),
  map(['######', '#.  .#', '# $  #', '# $ #', '#.  @#', '######']),
  map(['######', '# @ .#', '# $  #', '# $ #', '#.  .#', '######']),
  map(['######', '#..$.#', '#$  #', '#  # #', '#   @#', '######']),
  map(['######', '#.@ .#', '# $#.#', '#$ $ #', '#    #', '######']),
];

export const cleared = (floor: Floor, state: Position) => state.boxes.every((box) => floor.goals.includes(box));

/** Двинуть можно ровно один ящик и только в пустую клетку. По краям всех карт стены. */
export function push(floor: Floor, state: Position, delta: Direction): Position | null {
  const player = state.player + delta;
  if (floor.walls.includes(player)) return null;
  if (!state.boxes.includes(player)) return { player, boxes: state.boxes };
  const target = player + delta;
  if (floor.walls.includes(target) || state.boxes.includes(target)) return null;
  return { player, boxes: state.boxes.map((box) => box === player ? target : box) };
}

/** Поиск в ширину. Ящики равнозначны: перестановку повторно не обходим. */
export function solveDepot(floor: Floor, start: Position): Direction[] | null {
  const queue: { state: Position; path: Direction[] }[] = [{ state: start, path: [] }];
  const seen = new Set<string>();
  for (let head = 0; head < queue.length; head++) {
    const { state, path } = queue[head]!;
    if (cleared(floor, state)) return path;
    const key = [state.player, ...state.boxes.slice().sort()].join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    for (const step of Object.values(directions)) {
      const next = push(floor, state, step);
      if (next) queue.push({ state: next, path: [...path, step] });
    }
  }
  return null;
}

export function replay(level: number, steps: Direction[]) {
  const floor = depot[level];
  if (!floor || !Array.isArray(steps)) return null;
  let state = floor.start;
  for (const step of steps) {
    if (!Object.values(directions).includes(step) || cleared(floor, state)) return null;
    const next = push(floor, state, step);
    if (!next) return null;
    state = next;
  }
  return state;
}
