import { expect, test } from 'vitest';
import { attacked, bestDefence, botMove, forcesMate, inCheck, legalMoves, makeMove, mateKeys, parseFen, type Position, START_FEN, statusOf, toFen } from '@/ui/chat/wait-game/chess';
import { CHESS_PUZZLES } from '@/ui/chat/wait-game/chess-puzzles';

// Правила шахмат мини-игры (план GAME1, раздел 8; решение 0441). Число позиций по глубине (perft) сверяется с
// известными значениями: так проверяются все правила разом, включая рокировку, взятие на проходе и превращение.

const at = (fen: string): Position => {
  const position = parseFen(fen);
  if (!position) throw new Error(`FEN не разобран: ${fen}`);
  return position;
};

function perft(position: Position, depth: number): number {
  if (depth === 0) return 1;
  let nodes = 0;
  for (const move of legalMoves(position)) nodes += perft(makeMove(position, move), depth - 1);
  return nodes;
}

test('FEN: разбор и запись туда и обратно', () => {
  for (const fen of [START_FEN, 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', '8/8/8/3pP3/8/8/8/4K2k w - d6 0 3'])
    expect(toFen(at(fen))).toBe(fen);
  expect(parseFen('8/8/8 w - - 0 1')).toBeNull();
  expect(parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1')).toBeNull();
});

test('perft: начальная позиция', () => {
  const start = at(START_FEN);
  expect([1, 2, 3].map((depth) => perft(start, depth))).toEqual([20, 400, 8902]);
});

test('perft: позиция с рокировками, взятием на проходе и превращениями', () => {
  // "Kiwipete": известные значения 48 и 2039.
  expect(perft(at('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'), 2)).toBe(2039);
  // Эндшпиль с вертикальными связками и взятием на проходе: 14, 191, 2812, 43238.
  expect(perft(at('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'), 4)).toBe(43238);
  // Превращения и шахи: 6, 264, 9467.
  expect(perft(at('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1'), 3)).toBe(9467);
});

test('итог: мат, пат, ничья по материалу', () => {
  expect(statusOf(at('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1'))).toBe('checkmate');
  expect(statusOf(at('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'))).toBe('stalemate');
  expect(statusOf(at('7k/8/6K1/8/8/8/8/6N1 b - - 0 1'))).toBe('draw');
  expect(statusOf(at(START_FEN))).toBe('play');
});

test('решатель: мат в 1 и в 2, лишнего мата не находит', () => {
  const one = at('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1');
  expect(mateKeys(one, 1).map((m) => [m.from, m.to])).toEqual([[56, 0]]);
  const two = at('k7/8/2K5/8/8/8/8/7R w - - 0 1');
  expect(mateKeys(two, 1)).toHaveLength(0);
  expect(mateKeys(two, 2).length).toBeGreaterThan(0);
  expect(forcesMate(two, { from: 63, to: 7 }, 1)).toBe(false);
});

test('бот: берёт мат в один ход и бесплатного ферзя', () => {
  const mate = at('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1');
  expect(botMove(mate, () => 0)).toEqual({ from: 56, to: 0 });
  const queen = at('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1');
  expect(botMove(queen, () => 0)).toEqual({ from: 59, to: 27 });
});

test('задачи: ходят белые, мат ровно за заданное число ходов, ключевой ход один', () => {
  expect(CHESS_PUZZLES.length).toBeGreaterThanOrEqual(30);
  expect(new Set(CHESS_PUZZLES.map((puzzle) => puzzle.fen)).size).toBe(CHESS_PUZZLES.length);
  for (const puzzle of CHESS_PUZZLES) {
    const position = at(puzzle.fen);
    expect(position.turn, puzzle.fen).toBe('w');
    expect(inCheck(position), puzzle.fen).toBe(false);
    const blackKing = position.board.indexOf('k');
    expect(attacked(position.board, blackKing, 'w'), puzzle.fen).toBe(false);
    expect(mateKeys(position, puzzle.moves), puzzle.fen).toHaveLength(1);
    if (puzzle.moves === 2) expect(mateKeys(position, 1), puzzle.fen).toHaveLength(0);
  }
});

test('задачи "мат в 2": после ключа лучшая защита оставляет мат в 1', () => {
  for (const puzzle of CHESS_PUZZLES.filter((item) => item.moves === 2)) {
    const position = at(puzzle.fen);
    const [key] = mateKeys(position, 2);
    if (!key) throw new Error(puzzle.fen);
    const after = makeMove(position, key);
    const defence = bestDefence(after, 1);
    if (!defence) continue; // ключ сам поставил мат или пат невозможен: решатель уже проверил выше
    expect(mateKeys(makeMove(after, defence), 1).length, puzzle.fen).toBeGreaterThan(0);
  }
});
