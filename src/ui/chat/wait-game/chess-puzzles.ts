// Задачи шахмат для мини-игры (решение 0441): свои позиции, найдены перебором и проверены решателем chess.ts.
// Модульный тест tests/unit/wait-game-chess.test.ts проверяет каждую: ходят белые, мат ставится ровно за moves
// ходов и не раньше, ключевой ход один. Сначала задачи "мат в 1 ход", потом "мат в 2 хода", от простых к сложным.

export type ChessPuzzle = { fen: string; moves: 1 | 2 };

export const CHESS_PUZZLES: readonly ChessPuzzle[] = [
  { fen: '5k2/8/5K2/1R6/8/8/8/8 w - - 0 1', moves: 1 },
  { fen: '4k3/5N2/6K1/6Q1/8/8/8/8 w - - 0 1', moves: 1 },
  { fen: '8/6R1/8/8/8/3N4/k1K5/8 w - - 0 1', moves: 1 },
  { fen: '8/k7/8/5K2/1R6/8/8/4Q3 w - - 0 1', moves: 1 },
  { fen: '8/p6k/5B2/6Q1/8/5K2/8/8 w - - 0 1', moves: 1 },
  { fen: '8/4Q3/8/1p6/N7/8/8/k1K5 w - - 0 1', moves: 1 },
  { fen: 'B7/k6n/8/8/8/6K1/2B5/7Q w - - 0 1', moves: 1 },
  { fen: '1k6/6Q1/5K2/8/4B3/8/4r3/4B3 w - - 0 1', moves: 1 },
  { fen: '4k3/R4p2/8/3K4/8/8/6Q1/1N6 w - - 0 1', moves: 1 },
  { fen: '7b/8/2p2R2/8/8/5K1k/8/1B6 w - - 0 1', moves: 1 },
  { fen: '8/2p5/8/7k/5K2/3p2Q1/4p3/8 w - - 0 1', moves: 1 },
  { fen: '2R5/k7/2B5/5Q2/8/8/5pK1/8 w - - 0 1', moves: 1 },
  { fen: '8/3p2R1/4B3/8/8/8/8/1Q1K3k w - - 0 1', moves: 1 },
  { fen: '3r4/6Q1/5B2/8/8/2B2K2/2p5/7k w - - 0 1', moves: 1 },
  { fen: '8/8/8/4K3/7k/R7/8/8 w - - 0 1', moves: 2 },
  { fen: '2k5/8/3K4/8/5R2/8/8/8 w - - 0 1', moves: 2 },
  { fen: '2k5/8/8/K7/8/8/8/3Q4 w - - 0 1', moves: 2 },
  { fen: '8/3K4/k7/4R3/8/8/8/8 w - - 0 1', moves: 2 },
  { fen: '8/8/8/8/2R5/8/8/k2K4 w - - 0 1', moves: 2 },
  { fen: '3k4/8/5K2/8/8/2Q5/8/8 w - - 0 1', moves: 2 },
  { fen: '3k4/7Q/8/4K3/8/8/8/8 w - - 0 1', moves: 2 },
  { fen: '8/6k1/3R4/8/1Q1K4/8/8/8 w - - 0 1', moves: 2 },
  { fen: 'k7/3KN3/8/5R2/8/8/8/8 w - - 0 1', moves: 2 },
  { fen: '1k6/8/K7/4R3/8/8/8/4N3 w - - 0 1', moves: 2 },
  { fen: '8/8/5N2/8/2K5/8/k7/5R2 w - - 0 1', moves: 2 },
  { fen: '4k3/8/7K/8/3R4/8/8/3R4 w - - 0 1', moves: 2 },
  { fen: '3k4/8/8/4R3/8/5R2/3P4/1K6 w - - 0 1', moves: 2 },
  { fen: '7k/8/4K3/4pR2/8/6p1/8/8 w - - 0 1', moves: 2 },
  { fen: 'R5R1/8/7k/8/5P2/8/8/4K3 w - - 0 1', moves: 2 },
  { fen: '8/2K5/7k/1R1Q4/8/8/8/3N4 w - - 0 1', moves: 2 },
];
