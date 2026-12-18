export type Receipt = { items: number[]; target: number };

export const basket = (round: Receipt, chosen: number[]) => chosen.reduce((sum, i) => sum + round.items[i]!, 0);

/** Цены целые, в тысячах сумов. Перебираем не более 255 непустых корзин. */
export function targetChoices(round: Receipt) {
  const matches: number[][] = [];
  for (let mask = 1; mask < 1 << round.items.length; mask++) {
    const indices = round.items.map((_, i) => i).filter((i) => mask & (1 << i));
    if (basket(round, indices) === round.target) matches.push(indices);
  }
  return matches;
}

function shuffle(values: number[]) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [values[i], values[j]] = [values[j]!, values[i]!];
  }
  return values;
}

export function prices(level: number): Receipt {
  const count = level ? 8 : 6;
  for (let attempt = 0; attempt < 30; attempt++) {
    const items = shuffle(Array.from({ length: 38 }, (_, i) => i + 3)).slice(0, count);
    const target = items.slice(0, level + 2).reduce((sum, n) => sum + n);
    const round = { items: shuffle(items), target };
    if (targetChoices(round).length === 1) return round;
  }
  // При неудачной серии перемешиваний следующая цена больше всей нужной суммы.
  return { items: shuffle([3, 5, 9, 18, 36, 42, 47, 58].slice(0, count)), target: [8, 17, 35][level]! };
}

export function priceHint(round: Receipt, chosen: number[]) {
  const solution = targetChoices(round)[0]!;
  return chosen.find((i) => !solution.includes(i)) ?? solution.find((i) => !chosen.includes(i));
}
