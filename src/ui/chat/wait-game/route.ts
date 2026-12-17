// Первая точка каждого района - склад, остальные - магазины. Улицы образуют сетку 6 на 5.
export const city: number[][] = [
  [24, 1, 28, 10, 12],
  [0, 17, 26, 2, 19],
  [14, 29, 18, 4, 0, 16],
  [25, 23, 3, 13, 10, 27],
  [11, 12, 21, 4, 25, 1, 29],
  [20, 4, 13, 23, 6, 27, 10],
];

export const col = (cell: number) => cell % 6;
export const row = (cell: number) => Math.floor(cell / 6);
const distance = (from: number, to: number) => Math.abs(col(from) - col(to)) + Math.abs(row(from) - row(to));

export function routeCost(path: number[]) {
  return path.reduce((sum, cell, i) => i ? sum + distance(path[i - 1]!, cell) : 0, 0);
}

/** До шести адресов: перебираем все продолжения и отсекаем длинные. Возврат на склад не нужен. */
export function routePlan(stops: number[], visited: number[]) {
  let best = Infinity;
  let result: number[] = [];
  const path = [...visited];
  const visit = (from: number, length: number) => {
    if (length >= best) return;
    if (path.length === stops.length - 1) {
      best = length;
      result = path.slice();
      return;
    }
    for (const next of stops) {
      if (next === stops[0] || path.includes(next)) continue;
      path.push(next);
      visit(next, length + distance(from, next));
      path.pop();
    }
  };
  visit(visited.at(-1) ?? stops[0]!, 0);
  return result;
}
