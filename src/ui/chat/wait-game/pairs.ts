export type Pairs = { cards: number[]; found: number[]; open: number[]; moves: number };

export function deck(size: number): number[] {
  const cards = Array.from({ length: size * 2 }, (_, i) => i % size);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}

export const memoryWon = (game: Pairs) => game.found.length === game.cards.length;
export const isPair = ({ cards, open }: Pairs) => open.length === 2 && cards[open[0]!] === cards[open[1]!];

export function flip(game: Pairs, index: number): Pairs {
  if (game.open.length === 2 || game.cards[index] === undefined || game.found.includes(index) || game.open.includes(index)) return game;
  const open = [...game.open, index];
  const next = { ...game, open, moves: game.moves + game.open.length };
  return isPair(next) ? { ...next, found: [...game.found, ...open], open: [] } : next;
}

export function validPairs(game: Pairs) {
  const { cards, found, open, moves } = game;
  const size = cards.length / 2;
  if (![6, 8].includes(size) || !Number.isSafeInteger(moves) || moves < found.length / 2 || open.length > 2 || isPair(game)) return false;
  if (!Array.isArray(open) || !Array.isArray(found) || !Array.isArray(cards)) return false;
  const used = [...found, ...open];
  if (new Set(used).size !== used.length || used.some((i) => !Number.isInteger(i) || cards[i] === undefined)) return false;
  for (let i = 0; i < size; i++) {
    if (cards.filter((kind) => kind === i).length !== 2 || found.filter((p) => cards[p] === i).length === 1) return false;
  }
  return true;
}
