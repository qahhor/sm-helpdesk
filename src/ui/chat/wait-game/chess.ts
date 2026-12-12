// Шахматы для мини-игры в чате (план GAME1, раздел 8; решение 0441). Правила без React и без браузера: ходы по
// правилам ФИДЕ (рокировка, взятие на проходе, превращение), шах, мат, пат, ничья при недостатке материала и по
// правилу 50 ходов. Решатель "мат в N" проверяет задачи в модульных тестах и ответ игрока в задаче, лёгкий бот
// играет партию. Библиотек нет: кусок игры грузится отдельно по кнопке и должен оставаться маленьким.
//
// Доска - 64 клетки в порядке FEN: 0 = a8, 7 = h8, 56 = a1, 63 = h1. Фигура - буква FEN: заглавная белая
// (PNBRQK), строчная чёрная (pnbrqk), пустая клетка - ''.

export type Color = 'w' | 'b';
export type Promo = 'q' | 'r' | 'b' | 'n';
export type Position = { board: string[]; turn: Color; castling: string; ep: number; half: number; full: number };
export type Move = { from: number; to: number; promo?: Promo };
export type Status = 'play' | 'checkmate' | 'stalemate' | 'draw';

const FILES = 'abcdefgh';
const KNIGHT = [-17, -15, -10, -6, 6, 10, 15, 17];
const KING = [-9, -8, -7, -1, 1, 7, 8, 9];
const ROOK_DIRS = [-8, 8, -1, 1];
const BISHOP_DIRS = [-9, -7, 7, 9];

export const fileOf = (square: number) => square & 7;
export const rankOf = (square: number) => 8 - (square >> 3);
/** Имя клетки: "e4". */
export const squareName = (square: number) => `${FILES[fileOf(square)]}${rankOf(square)}`;
export const colorOf = (piece: string): Color | null => (piece === '' ? null : piece === piece.toUpperCase() ? 'w' : 'b');
const other = (color: Color): Color => (color === 'w' ? 'b' : 'w');
/** Шаг по доске без перехода через край: разница вертикалей не больше 2 (конь) или 1 (остальные). */
const step = (from: number, delta: number, maxFile: number) => {
  const to = from + delta;
  return to >= 0 && to < 64 && Math.abs(fileOf(to) - fileOf(from)) <= maxFile ? to : -1;
};

/** Позиция из FEN или null, если запись не разбирается. */
export function parseFen(fen: string): Position | null {
  const [placement, turn, castling = '-', ep = '-', half = '0', full = '1'] = fen.trim().split(/\s+/);
  if (!placement || (turn !== 'w' && turn !== 'b')) return null;
  const board: string[] = [];
  for (const row of placement.split('/')) {
    let width = 0;
    for (const char of row) {
      if (/[1-8]/.test(char)) {
        for (let i = 0; i < Number(char); i++) board.push('');
        width += Number(char);
      } else if (/[pnbrqkPNBRQK]/.test(char)) {
        board.push(char);
        width += 1;
      } else return null;
    }
    if (width !== 8) return null;
  }
  if (board.length !== 64) return null;
  const epSquare = ep === '-' ? -1 : FILES.indexOf(ep[0] ?? '') + (8 - Number(ep[1])) * 8;
  return { board, turn, castling: castling === '-' ? '' : castling, ep: Number.isNaN(epSquare) ? -1 : epSquare, half: Number(half) || 0, full: Number(full) || 1 };
}

/** FEN позиции. */
export function toFen(position: Position): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let row = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const piece = position.board[r * 8 + f] as string;
      if (piece === '') empty++;
      else {
        if (empty) row += String(empty);
        empty = 0;
        row += piece;
      }
    }
    rows.push(row + (empty ? String(empty) : ''));
  }
  return `${rows.join('/')} ${position.turn} ${position.castling || '-'} ${position.ep < 0 ? '-' : squareName(position.ep)} ${position.half} ${position.full}`;
}

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Бьёт ли сторона by клетку square. */
export function attacked(board: string[], square: number, by: Color): boolean {
  const own = (piece: string, type: string) => piece === (by === 'w' ? type.toUpperCase() : type);
  // Пешка бьёт по диагонали вперёд: белая с клетки ниже, чёрная с клетки выше.
  for (const delta of by === 'w' ? [7, 9] : [-7, -9]) {
    const from = step(square, delta, 1);
    if (from >= 0 && own(board[from] as string, 'p')) return true;
  }
  for (const delta of KNIGHT) {
    const from = step(square, delta, 2);
    if (from >= 0 && own(board[from] as string, 'n')) return true;
  }
  for (const delta of KING) {
    const from = step(square, delta, 1);
    if (from >= 0 && own(board[from] as string, 'k')) return true;
  }
  const ray = (dirs: number[], types: string) => {
    for (const delta of dirs) {
      let from = square;
      for (;;) {
        from = step(from, delta, 1);
        if (from < 0) break;
        const piece = board[from] as string;
        if (piece === '') continue;
        if (colorOf(piece) === by && types.includes(piece.toLowerCase())) return true;
        break;
      }
    }
    return false;
  };
  return ray(ROOK_DIRS, 'rq') || ray(BISHOP_DIRS, 'bq');
}

const kingSquare = (board: string[], color: Color) => board.indexOf(color === 'w' ? 'K' : 'k');

/** Под шахом ли сторона, которая ходит. */
export function inCheck(position: Position): boolean {
  const king = kingSquare(position.board, position.turn);
  return king >= 0 && attacked(position.board, king, other(position.turn));
}

/** Ходы по правилам фигур без проверки, остаётся ли король под ударом. */
function pseudoMoves(position: Position): Move[] {
  const { board, turn } = position;
  const moves: Move[] = [];
  const push = (from: number, to: number) => {
    const piece = board[from] as string;
    if (piece.toLowerCase() === 'p' && (rankOf(to) === 8 || rankOf(to) === 1)) for (const promo of ['q', 'r', 'b', 'n'] as const) moves.push({ from, to, promo });
    else moves.push({ from, to });
  };
  for (let from = 0; from < 64; from++) {
    const piece = board[from] as string;
    if (colorOf(piece) !== turn) continue;
    const type = piece.toLowerCase();
    if (type === 'p') {
      const forward = turn === 'w' ? -8 : 8;
      const one = from + forward;
      if (one >= 0 && one < 64 && board[one] === '') {
        push(from, one);
        const startRank = turn === 'w' ? 2 : 7;
        const two = one + forward;
        if (rankOf(from) === startRank && board[two] === '') moves.push({ from, to: two });
      }
      for (const side of [-1, 1]) {
        const to = step(from, forward + side, 1);
        if (to < 0) continue;
        if (colorOf(board[to] as string) === other(turn) || to === position.ep) push(from, to);
      }
    } else if (type === 'n' || type === 'k') {
      for (const delta of type === 'n' ? KNIGHT : KING) {
        const to = step(from, delta, type === 'n' ? 2 : 1);
        if (to >= 0 && colorOf(board[to] as string) !== turn) moves.push({ from, to });
      }
      if (type === 'k') moves.push(...castlingMoves(position, from));
    } else {
      const dirs = type === 'r' ? ROOK_DIRS : type === 'b' ? BISHOP_DIRS : [...ROOK_DIRS, ...BISHOP_DIRS];
      for (const delta of dirs) {
        let to = from;
        for (;;) {
          to = step(to, delta, 1);
          if (to < 0) break;
          const target = board[to] as string;
          if (colorOf(target) === turn) break;
          moves.push({ from, to });
          if (target !== '') break;
        }
      }
    }
  }
  return moves;
}

function castlingMoves(position: Position, from: number): Move[] {
  const { board, turn, castling } = position;
  const home = turn === 'w' ? 60 : 4;
  if (from !== home || attacked(board, home, other(turn))) return [];
  const moves: Move[] = [];
  const rights = turn === 'w' ? { king: 'K', queen: 'Q', rook: 'R' } : { king: 'k', queen: 'q', rook: 'r' };
  if (castling.includes(rights.king) && board[home + 3] === rights.rook && board[home + 1] === '' && board[home + 2] === '' && !attacked(board, home + 1, other(turn)) && !attacked(board, home + 2, other(turn)))
    moves.push({ from, to: home + 2 });
  if (castling.includes(rights.queen) && board[home - 4] === rights.rook && board[home - 1] === '' && board[home - 2] === '' && board[home - 3] === '' && !attacked(board, home - 1, other(turn)) && !attacked(board, home - 2, other(turn)))
    moves.push({ from, to: home - 2 });
  return moves;
}

/** Позиция после хода (ход не проверяется: берите его из legalMoves). */
export function makeMove(position: Position, move: Move): Position {
  const board = position.board.slice();
  const piece = board[move.from] as string;
  const type = piece.toLowerCase();
  const captured = board[move.to] as string;
  board[move.to] = move.promo ? (position.turn === 'w' ? move.promo.toUpperCase() : move.promo) : piece;
  board[move.from] = '';
  // Взятие на проходе: побитая пешка стоит рядом, а не на клетке хода.
  if (type === 'p' && move.to === position.ep) board[move.to + (position.turn === 'w' ? 8 : -8)] = '';
  // Рокировка: ладья перепрыгивает через короля.
  if (type === 'k' && Math.abs(move.to - move.from) === 2) {
    const kingSide = move.to > move.from;
    board[kingSide ? move.from + 1 : move.from - 1] = board[kingSide ? move.from + 3 : move.from - 4] as string;
    board[kingSide ? move.from + 3 : move.from - 4] = '';
  }
  let castling = position.castling;
  const drop = (squares: number[], letters: string) => {
    if (squares.includes(move.from) || squares.includes(move.to)) castling = castling.replace(new RegExp(`[${letters}]`, 'g'), '');
  };
  drop([60], 'KQ');
  drop([4], 'kq');
  drop([63], 'K');
  drop([56], 'Q');
  drop([7], 'k');
  drop([0], 'q');
  const ep = type === 'p' && Math.abs(move.to - move.from) === 16 ? (move.from + move.to) / 2 : -1;
  return {
    board,
    turn: other(position.turn),
    castling,
    ep,
    half: type === 'p' || captured !== '' ? 0 : position.half + 1,
    full: position.turn === 'b' ? position.full + 1 : position.full,
  };
}

/** Ходы, после которых свой король не под ударом. */
export function legalMoves(position: Position): Move[] {
  return pseudoMoves(position).filter((move) => {
    const next = makeMove(position, move);
    const king = kingSquare(next.board, position.turn);
    return king >= 0 && !attacked(next.board, king, next.turn);
  });
}

/** Мало материала для мата: короли и не больше одной лёгкой фигуры. */
function insufficient(board: string[]): boolean {
  const rest = board.filter((piece) => piece !== '' && piece.toLowerCase() !== 'k');
  return rest.length === 0 || (rest.length === 1 && 'bn'.includes((rest[0] as string).toLowerCase()));
}

/** Итог позиции для стороны, которая ходит. */
export function statusOf(position: Position): Status {
  if (legalMoves(position).length === 0) return inCheck(position) ? 'checkmate' : 'stalemate';
  if (position.half >= 100 || insufficient(position.board)) return 'draw';
  return 'play';
}

export const sameMove = (a: Move, b: Move) => a.from === b.from && a.to === b.to && (a.promo ?? 'q') === (b.promo ?? 'q');

/**
 * Ставит ли ход мат не позже чем за moves своих ходов при любой защите. moves = 1: ход сразу матует.
 */
export function forcesMate(position: Position, move: Move, moves: number): boolean {
  const next = makeMove(position, move);
  const replies = legalMoves(next);
  if (replies.length === 0) return inCheck(next);
  if (moves <= 1) return false;
  return replies.every((reply) => {
    const after = makeMove(next, reply);
    return legalMoves(after).some((own) => forcesMate(after, own, moves - 1));
  });
}

/** Все первые ходы, которые ставят мат не позже чем за moves ходов. */
export function mateKeys(position: Position, moves: number): Move[] {
  return legalMoves(position).filter((move) => forcesMate(position, move, moves));
}

/**
 * Защита в задаче: ответ, после которого мат ставится позже всего (у нападающего меньше всего матующих ходов). Так
 * бот в задаче не сдаётся первым попавшимся ходом.
 */
export function bestDefence(position: Position, remaining: number): Move | null {
  const replies = legalMoves(position);
  if (replies.length === 0) return null;
  let best: Move | null = null;
  let bestScore = Infinity;
  for (const reply of replies) {
    const after = makeMove(position, reply);
    const score = mateKeys(after, remaining).length;
    if (score < bestScore) {
      bestScore = score;
      best = reply;
    }
  }
  return best;
}

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Материал с точки зрения белых. */
function material(board: string[]): number {
  let sum = 0;
  for (const piece of board) if (piece !== '') sum += (colorOf(piece) === 'w' ? 1 : -1) * (VALUE[piece.toLowerCase()] ?? 0);
  return sum;
}

/** Оценка для стороны, которая ходит: мат, пат и материал, с небольшой поправкой за центр для живости. */
function evaluate(position: Position, depth: number): number {
  const moves = legalMoves(position);
  if (moves.length === 0) return inCheck(position) ? -1000 - depth : 0;
  if (depth === 0) {
    const sign = position.turn === 'w' ? 1 : -1;
    let centre = 0;
    for (const square of [27, 28, 35, 36]) {
      const color = colorOf(position.board[square] as string);
      if (color) centre += color === position.turn ? 0.1 : -0.1;
    }
    return sign * material(position.board) + centre;
  }
  let best = -Infinity;
  for (const move of moves) best = Math.max(best, -evaluate(makeMove(position, move), depth - 1));
  return best;
}

/**
 * Лёгкий бот: смотрит на ход вперёд и ответ соперника (глубина 2), берёт мат и не отдаёт фигуру даром, но
 * комбинаций не видит. Из равных ходов выбирает случайный: партии не повторяются.
 */
export function botMove(position: Position, random: () => number = Math.random): Move | null {
  const moves = legalMoves(position);
  if (moves.length === 0) return null;
  let best: Move[] = [];
  let bestScore = -Infinity;
  for (const move of moves) {
    const score = -evaluate(makeMove(position, move), 1);
    if (score > bestScore + 0.05) {
      bestScore = score;
      best = [move];
    } else if (Math.abs(score - bestScore) <= 0.05) best.push(move);
  }
  return best[Math.floor(random() * best.length)] ?? null;
}
