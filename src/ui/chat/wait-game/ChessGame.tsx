'use client';

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import {
  bestDefence,
  botMove,
  colorOf,
  forcesMate,
  inCheck,
  legalMoves,
  makeMove,
  mateKeys,
  type Move,
  parseFen,
  type Position,
  squareName,
  START_FEN,
  statusOf,
  toFen,
} from './chess';
import { CHESS_PUZZLES } from './chess-puzzles';
import { fillText, type WaitGameLabels } from './labels';
import type { Reply } from './OrderSort';

// Шахматы, пока клиент ждёт ответа (план GAME1, раздел 8; решение 0461). Вторая игра в панели мини-игры, грузится
// отдельным куском только при выборе. Два режима: задачи "мат в 1-2 хода" (свои позиции, проверены решателем в
// модульных тестах) и короткая партия с лёгким ботом. Игрок всегда белыми, белые внизу. Превращение пешки - в
// ферзя. Доска и фигуры в цветах Smartup (токены слоя 2 board-* и piece-*), фигуры свои: рисунок под игру, без
// шрифтовых значков. Тез неподвижен (ТЗ 8.13), меняется поза. Клетки - кнопки с подписью "e4, белый конь",
// стрелки ходят по доске, Enter или пробел выбирает фигуру и клетку. Партия и задача живут в хранилище вкладки.

type Pose = 'main' | 'virazh';
type Mode = 'puzzle' | 'game';
type PuzzleState = { index: number; fen: string; left: number; done: boolean };
type GameState = { fen: string; history: string[]; done: boolean };
type Saved = { mode: Mode; puzzle: PuzzleState; game: GameState };

const STATE_KEY = 'hub:wait-game-chess';
const SOLVED_KEY = 'hub:wait-game-chess-solved';
/** Сколько прежних позиций партии храним для "Отменить ход". */
const HISTORY_LIMIT = 120;
/** Пауза перед ответом бота: ход игрока успевает отрисоваться и прозвучать. */
const BOT_DELAY_MS = 450;
let memory: Saved | null = null;

const freshPuzzle = (index: number): PuzzleState => {
  const puzzle = CHESS_PUZZLES[index % CHESS_PUZZLES.length] ?? CHESS_PUZZLES[0];
  return { index: index % CHESS_PUZZLES.length, fen: puzzle?.fen ?? START_FEN, left: puzzle?.moves ?? 1, done: false };
};
const freshGame = (): GameState => ({ fen: START_FEN, history: [], done: false });

function loadSaved(): Saved {
  const fallback: Saved = memory ? settle(memory) : { mode: 'puzzle', puzzle: freshPuzzle(0), game: freshGame() };
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(STATE_KEY) ?? 'null') as Partial<Saved> | null;
    if (!raw) return fallback;
    const puzzle = raw.puzzle;
    const game = raw.game;
    const puzzleOk =
      puzzle !== undefined &&
      Number.isInteger(puzzle.index) &&
      puzzle.index >= 0 &&
      puzzle.index < CHESS_PUZZLES.length &&
      typeof puzzle.fen === 'string' &&
      parseFen(puzzle.fen) !== null &&
      (puzzle.left === 1 || puzzle.left === 2);
    const gameOk =
      game !== undefined &&
      typeof game.fen === 'string' &&
      parseFen(game.fen) !== null &&
      Array.isArray(game.history) &&
      game.history.every((fen) => typeof fen === 'string' && parseFen(fen) !== null);
    return settle({
      mode: raw.mode === 'game' ? 'game' : 'puzzle',
      puzzle: puzzleOk ? { ...puzzle, done: puzzle.done === true } : fallback.puzzle,
      game: gameOk ? { ...game, history: game.history.slice(-HISTORY_LIMIT), done: game.done === true } : fallback.game,
    });
  } catch {
    return fallback;
  }
}

/**
 * Панель свернули или переключили игру, пока чёрные думали: позиция сохранена с ходом чёрных. Ответ чёрных делается
 * сразу при открытии, иначе игрок взял бы их фигуры.
 */
function settle(saved: Saved): Saved {
  const puzzle = parseFen(saved.puzzle.fen);
  const game = parseFen(saved.game.fen);
  let next = saved;
  if (puzzle && puzzle.turn === 'b' && !saved.puzzle.done) {
    const defence = bestDefence(puzzle, saved.puzzle.left);
    next = defence ? { ...next, puzzle: { ...next.puzzle, fen: toFen(makeMove(puzzle, defence)) } } : { ...next, puzzle: freshPuzzle(saved.puzzle.index) };
  }
  if (game && game.turn === 'b' && !saved.game.done) {
    const answer = botMove(game);
    next = { ...next, game: answer ? { ...next.game, fen: toFen(makeMove(game, answer)), done: statusOf(makeMove(game, answer)) !== 'play' } : { ...next.game, done: true } };
  }
  return next;
}

function save(saved: Saved): void {
  memory = saved;
  try {
    window.sessionStorage.setItem(STATE_KEY, JSON.stringify(saved));
  } catch {
    // память страницы уже обновлена
  }
}

function readSolved(): number[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(SOLVED_KEY) ?? '[]') as unknown;
    return Array.isArray(value) ? value.filter((index): index is number => Number.isInteger(index)) : [];
  } catch {
    return [];
  }
}

function writeSolved(solved: number[]): void {
  try {
    window.localStorage.setItem(SOLVED_KEY, JSON.stringify(solved));
  } catch {
    // без счётчика задачи те же
  }
}

/** Фигуры: свои силуэты. Белые - светлая заливка с тёмным контуром, чёрные - тёмная заливка со светлыми линиями. */
const PIECE_SHAPES: Record<string, (fill: string, line: string, detail: string) => ReactNode> = {
  p: (fill) => (
    <>
      <circle className={fill} cx="22.5" cy="13" r="5.5" />
      <path className={fill} d="M15.5 34c0-6 2.6-9.6 7-12.6 4.4 3 7 6.6 7 12.6z" />
      <rect className={fill} x="11" y="34" width="23" height="5" rx="2" />
    </>
  ),
  r: (fill, _line, detail) => (
    <>
      <path className={fill} d="M14.5 34l1.8-15h12.4l1.8 15z" />
      <path className={fill} d="M13 19V9h4v3h3V9h5v3h3V9h4v10z" />
      <rect className={fill} x="11" y="34" width="23" height="5" rx="2" />
      <path className={detail} d="M16 22.5h13" />
    </>
  ),
  n: (fill, _line, detail) => (
    <>
      <path className={fill} d="M13 34c0-7 3.6-10.4 6.4-14.2l-5.2 2.4c-2.8 1.3-5-1.6-3.4-3.8L18 9.6 19 5.5l3.2 3.6C29 9.4 33.5 15 33.5 23v11z" />
      <rect className={fill} x="11" y="34" width="23" height="5" rx="2" />
      <circle className={cn(detail, 'fill-current stroke-0')} cx="20.5" cy="13.5" r="1.6" />
      <path className={detail} d="M26 12.5c2.6 2.2 3.8 5.6 3.8 10" />
    </>
  ),
  b: (fill, _line, detail) => (
    <>
      <circle className={fill} cx="22.5" cy="6" r="2.4" />
      <path className={fill} d="M22.5 8.6c-4.8 3.8-7 7.6-7 11 0 3 3 4.9 7 4.9s7-1.9 7-4.9c0-3.4-2.2-7.2-7-11z" />
      <path className={fill} d="M15.5 34c0-4.6 2.4-7 4-9.5h6c1.6 2.5 4 4.9 4 9.5z" />
      <rect className={fill} x="11" y="34" width="23" height="5" rx="2" />
      <path className={detail} d="M24.6 13.4l-3.8 5" />
    </>
  ),
  q: (fill) => (
    <>
      <path className={fill} d="M11.5 31L8.5 15.5l6 6.5 1.6-11.2 4.2 9.6 2.2-12.4 2.2 12.4 4.2-9.6 1.6 11.2 6-6.5L33.5 31z" />
      {[
        [8.5, 13.6],
        [16.1, 8.8],
        [22.5, 5.9],
        [28.9, 8.8],
        [36.5, 13.6],
      ].map(([cx, cy]) => (
        <circle key={cx} className={fill} cx={cx} cy={cy} r="2" />
      ))}
      <rect className={fill} x="10" y="31" width="25" height="7" rx="2" />
    </>
  ),
  k: (fill, line, detail) => (
    <>
      <path className={cn(line, 'stroke-3')} d="M22.5 3.5v8M19 7h7" />
      <path className={fill} d="M12 18.5c1-4.2 5.4-6.5 10.5-6.5s9.5 2.3 10.5 6.5z" />
      <path className={fill} d="M12 18.5h21l-2.2 12.5H14.2z" />
      <rect className={fill} x="10" y="31" width="25" height="7" rx="2" />
      <path className={detail} d="M14.5 24.5h16" />
    </>
  ),
};

function Piece({ piece }: { piece: string }) {
  const white = colorOf(piece) === 'w';
  const fill = white ? 'fill-piece-white stroke-piece-black' : 'fill-piece-black stroke-piece-black';
  const line = 'fill-none stroke-piece-black';
  const detail = white ? 'fill-none stroke-piece-black text-piece-black' : 'fill-none stroke-piece-white text-piece-white';
  return (
    <svg viewBox="0 0 45 45" aria-hidden strokeLinecap="round" strokeLinejoin="round" className="relative z-raised size-5/6 stroke-2 motion-safe:transition-transform">
      {PIECE_SHAPES[piece.toLowerCase()]?.(fill, line, detail)}
    </svg>
  );
}

const PIECE_KEYS: Record<string, keyof WaitGameLabels> = {
  P: 'chessWP',
  N: 'chessWN',
  B: 'chessWB',
  R: 'chessWR',
  Q: 'chessWQ',
  K: 'chessWK',
  p: 'chessBP',
  n: 'chessBN',
  b: 'chessBB',
  r: 'chessBR',
  q: 'chessBQ',
  k: 'chessBK',
};
const NAME_KEYS: Record<string, keyof WaitGameLabels> = { p: 'chessP', n: 'chessN', b: 'chessB', r: 'chessR', q: 'chessQ', k: 'chessK' };

const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

export default function Chess({ labels, reply }: { labels: WaitGameLabels; reply: Reply }) {
  const [saved, setSaved] = useState(loadSaved);
  const [solved, setSolved] = useState(readSolved);
  const [selected, setSelected] = useState<number | null>(null);
  const [last, setLast] = useState<Move | null>(null);
  const [hint, setHint] = useState<number | null>(null);
  const [focus, setFocus] = useState(52);
  const [busy, setBusy] = useState(false);
  const [tez, setTez] = useState<{ pose: Pose; line: string }>(() => ({ pose: 'main', line: introLine(saved) }));
  const squares = useRef<(HTMLButtonElement | null)[]>([]);
  const toReply = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<number | null>(null);
  const paused = reply !== null;
  const mode = saved.mode;
  const current = mode === 'puzzle' ? saved.puzzle : saved.game;
  const position = parseFen(current.fen) as Position;
  const puzzle = CHESS_PUZZLES[saved.puzzle.index];

  function introLine(state: Saved): string {
    if (state.mode === 'game') return labels.chessGameRules;
    const moves = CHESS_PUZZLES[state.puzzle.index]?.moves ?? 1;
    return moves === 1 ? labels.chessRules1 : labels.chessRules2;
  }

  useEffect(() => {
    if (paused) toReply.current?.focus();
  }, [paused]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const update = (next: Saved) => {
    setSaved(next);
    save(next);
  };

  const pieceName = (piece: string) => labels[PIECE_KEYS[piece] as keyof WaitGameLabels];
  const moveText = (from: Position, move: Move) =>
    fillText(from.board[move.to] ? labels.chessTake : labels.chessTo, {
      piece: labels[NAME_KEYS[(from.board[move.from] as string).toLowerCase()] as keyof WaitGameLabels],
      from: squareName(move.from),
      to: squareName(move.to),
    });

  const reset = (next: Saved, line: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    setBusy(false);
    setSelected(null);
    setLast(null);
    setHint(null);
    update(next);
    setTez({ pose: 'main', line });
    squares.current[focus]?.focus();
  };

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    reset({ ...saved, mode: next }, introLine({ ...saved, mode: next }));
  };

  const openPuzzle = (index: number) => {
    const next = { ...saved, mode: 'puzzle' as const, puzzle: freshPuzzle(index) };
    reset(next, introLine(next));
  };

  const finishGame = (after: Position, byPlayer: boolean, state: Saved): boolean => {
    const status = statusOf(after);
    if (status === 'play') return false;
    update({ ...state, game: { ...state.game, done: true } });
    const line = status === 'checkmate' ? (byPlayer ? labels.chessWin : labels.chessLose) : status === 'stalemate' ? labels.chessStalemate : labels.chessDraw;
    setTez({ pose: status === 'checkmate' && !byPlayer ? 'virazh' : 'main', line });
    return true;
  };

  const playPuzzle = (move: Move) => {
    const left = saved.puzzle.left;
    if (!forcesMate(position, move, left)) return setTez({ pose: 'virazh', line: labels.chessNotMate });
    const after = makeMove(position, move);
    setLast(move);
    setHint(null);
    if (statusOf(after) === 'checkmate') {
      update({ ...saved, puzzle: { ...saved.puzzle, fen: toFen(after), left: 0, done: true } });
      if (!solved.includes(saved.puzzle.index)) {
        const next = [...solved, saved.puzzle.index];
        setSolved(next);
        writeSolved(next);
      }
      return setTez({ pose: 'main', line: labels.chessSolved });
    }
    const state: Saved = { ...saved, puzzle: { ...saved.puzzle, fen: toFen(after), left: left - 1 } };
    update(state);
    setBusy(true);
    setTez({ pose: 'main', line: labels.chessRight });
    timer.current = window.setTimeout(() => {
      timer.current = null;
      const defence = bestDefence(after, left - 1);
      setBusy(false);
      if (!defence) return;
      const answered = makeMove(after, defence);
      setLast(defence);
      update({ ...state, puzzle: { ...state.puzzle, fen: toFen(answered) } });
      setTez({ pose: 'main', line: fillText(labels.chessReply, { move: moveText(after, defence) }) });
    }, BOT_DELAY_MS);
  };

  const playGame = (move: Move) => {
    const after = makeMove(position, move);
    const text = moveText(position, move);
    const state: Saved = { ...saved, game: { fen: toFen(after), history: [...saved.game.history, saved.game.fen].slice(-HISTORY_LIMIT), done: false } };
    update(state);
    setLast(move);
    if (finishGame(after, true, state)) return;
    setBusy(true);
    setTez({ pose: 'main', line: fillText(labels.chessThinking, { move: capital(text) }) });
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setBusy(false);
      const answer = botMove(after);
      if (!answer) return;
      const answered = makeMove(after, answer);
      const next: Saved = { ...state, game: { ...state.game, fen: toFen(answered) } };
      update(next);
      setLast(answer);
      if (finishGame(answered, false, next)) return;
      const check = inCheck(answered);
      setTez({ pose: check ? 'virazh' : 'main', line: fillText(check ? labels.chessBotCheck : labels.chessBot, { move: moveText(after, answer) }) });
    }, BOT_DELAY_MS);
  };

  const tap = (square: number) => {
    setFocus(square);
    if (busy || current.done || paused) return;
    const piece = position.board[square] as string;
    const mine = piece !== '' && colorOf(piece) === 'w' && position.turn === 'w';
    if (selected === null || (mine && selected !== square)) {
      if (!mine) return;
      if (!legalMoves(position).some((move) => move.from === square)) return setTez({ pose: 'main', line: labels.chessStuck });
      setSelected(square);
      return setTez({ pose: 'main', line: fillText(labels.chessPicked, { piece: capital(pieceName(piece)), square: squareName(square) }) });
    }
    if (selected === square) return setSelected(null);
    const move = legalMoves(position).find((candidate) => candidate.from === selected && candidate.to === square && (candidate.promo ?? 'q') === 'q');
    setSelected(null);
    if (!move) return setTez({ pose: 'virazh', line: labels.chessIllegal });
    if (mode === 'puzzle') playPuzzle(move);
    else playGame(move);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, square: number) => {
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowUp: -8, ArrowDown: 8 } as Record<string, number>)[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = square + step;
    if (next < 0 || next > 63 || (Math.abs(step) === 1 && next >> 3 !== square >> 3)) return;
    setFocus(next);
    squares.current[next]?.focus();
  };

  const undo = () => {
    const previous = saved.game.history[saved.game.history.length - 1];
    if (!previous || busy) return;
    reset({ ...saved, game: { fen: previous, history: saved.game.history.slice(0, -1), done: false } }, labels.chessUndone);
  };

  const showHint = () => {
    const key = mateKeys(position, saved.puzzle.left)[0];
    if (!key) return;
    setHint(key.from);
    setTez({ pose: 'main', line: fillText(labels.chessHintLine, { square: squareName(key.from) }) });
  };

  const targets = selected === null ? [] : legalMoves(position).filter((move) => move.from === selected).map((move) => move.to);
  const king = inCheck(position) ? position.board.indexOf(position.turn === 'w' ? 'K' : 'k') : -1;
  const chip = 'rounded-chip border border-border bg-card px-2.5 py-0.5 text-secondary-foreground';
  const segment = (pressed: boolean) =>
    cn('min-h-control-small rounded-control px-3 text-sm font-semibold', pressed ? 'bg-selected text-selected-foreground' : 'text-secondary-foreground hover:bg-card-soft');

  return (
    <div className="flex flex-col gap-3" data-wait-game-chess={mode}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label={labels.chessMode} className="inline-flex gap-0.5 rounded-control border border-border bg-card p-0.5">
          <button type="button" aria-pressed={mode === 'puzzle'} className={segment(mode === 'puzzle')} onClick={() => switchMode('puzzle')}>
            {labels.chessPuzzles}
          </button>
          <button type="button" aria-pressed={mode === 'game'} className={segment(mode === 'game')} onClick={() => switchMode('game')}>
            {labels.chessGame}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {mode === 'puzzle' ? (
            <span className={chip}>{fillText(labels.chessSolvedCount, { count: solved.length })}</span>
          ) : (
            <>
              <span className="rounded-chip bg-selected px-2.5 py-0.5 font-semibold text-selected-foreground">{labels.chessWhite}</span>
              <span className={chip}>{fillText(labels.chessMoveNo, { n: position.full })}</span>
            </>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1">
        <TezMark size={64} {...(paused || tez.pose === 'virazh' ? { pose: 'virazh' as const } : {})} className="-m-2.75" />
        {/* Номер и вид задачи в подписи реплики, а не отдельными плашками: на телефоне на ряд меньше (решение 0462). */}
        <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-card border border-border bg-card px-3 py-2 text-sm">
          <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
            <span className="font-semibold text-muted-foreground">{labels.tez}</span>
            {mode === 'puzzle' && (
              <span className="text-secondary-foreground">
                <span className="font-semibold text-foreground" data-wait-game-puzzle={saved.puzzle.index}>
                  {fillText(labels.chessPuzzle, { n: saved.puzzle.index + 1, total: CHESS_PUZZLES.length })}
                </span>
                {' · '}
                {puzzle?.moves === 2 ? labels.chessMate2 : labels.chessMate1}
              </span>
            )}
          </span>
          <span aria-live="polite" data-wait-game-line="">
            {paused ? labels.replyTez : tez.line}
          </span>
        </div>
      </div>

      <div className="relative flex flex-col gap-3">
        <div role="group" aria-label={labels.chessBoard} className="mx-auto grid w-full max-w-100 grid-cols-8 overflow-hidden rounded-control shadow-hairline">
          {position.board.map((piece, square) => {
            const file = square & 7;
            const rank = square >> 3;
            const light = (file + rank) % 2 === 0;
            const isLast = last !== null && (last.from === square || last.to === square);
            const target = targets.includes(square);
            return (
              <button
                key={square}
                ref={(node) => {
                  squares.current[square] = node;
                }}
                type="button"
                tabIndex={focus === square ? 0 : -1}
                data-square={squareName(square)}
                aria-pressed={selected === square}
                aria-label={fillText(labels.chessSquare, { square: squareName(square), piece: piece ? pieceName(piece) : labels.chessEmpty })}
                onClick={() => tap(square)}
                onKeyDown={(event) => onKeyDown(event, square)}
                className={cn(
                  'relative grid aspect-square place-items-center outline-none focus-visible:z-raised-focus focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring',
                  light ? 'bg-board-light' : 'bg-board-dark',
                  isLast && (light ? 'bg-board-last-light' : 'bg-board-last-dark'),
                  selected === square && 'bg-nav-active/60 [&>svg]:motion-safe:-translate-y-0.5',
                  hint === square && 'ring-3 ring-inset ring-nav-active',
                  king === square && 'before:absolute before:inset-1 before:rounded-chip before:bg-warning/70',
                  // Возможный ход: тёмная точка, взятие: кольцо. Цвет board-hint с контрастом 3:1 к обеим клеткам (решение 0462).
                  target && !piece && 'after:absolute after:size-1/4 after:rounded-chip after:bg-board-hint',
                  target && piece && 'after:absolute after:inset-0.5 after:rounded-chip after:border-3 after:border-board-hint',
                )}
              >
                {file === 0 && (
                  <span aria-hidden className={cn('absolute start-0.5 top-0.5 z-raised text-3xs font-semibold leading-none', light ? 'text-board-coord-light' : 'text-board-coord-dark')}>
                    {8 - rank}
                  </span>
                )}
                {rank === 7 && (
                  <span aria-hidden className={cn('absolute bottom-0.5 end-0.5 z-raised text-3xs font-semibold leading-none', light ? 'text-board-coord-light' : 'text-board-coord-dark')}>
                    {'abcdefgh'[file]}
                  </span>
                )}
                {piece && <Piece piece={piece} />}
              </button>
            );
          })}
        </div>

        {mode === 'puzzle' ? (
          saved.puzzle.done ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="small" onClick={() => openPuzzle(saved.puzzle.index + 1)}>
                {labels.chessNext}
              </Button>
              <Button type="button" size="small" variant="secondary" onClick={() => openPuzzle(saved.puzzle.index)}>
                {labels.chessRetry}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="small" variant="secondary" disabled={busy} onClick={showHint}>
                {labels.chessHint}
              </Button>
              <Button type="button" size="small" variant="secondary" onClick={() => openPuzzle(saved.puzzle.index)}>
                {labels.chessAgain}
              </Button>
              <Button type="button" size="small" variant="secondary" onClick={() => openPuzzle(saved.puzzle.index + 1)}>
                {labels.chessSkip}
              </Button>
            </div>
          )
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="small" variant="secondary" disabled={busy || saved.game.history.length === 0} onClick={undo}>
              {labels.undo}
            </Button>
            <Button type="button" size="small" variant="secondary" onClick={() => reset({ ...saved, game: freshGame() }, labels.chessGameRules)}>
              {labels.chessNew}
            </Button>
          </div>
        )}

        {reply && (
          <div role="alertdialog" aria-labelledby="wait-game-reply" aria-describedby="wait-game-reply-text" className="absolute inset-0 z-raised-cover flex flex-col items-center justify-center gap-2 rounded-card bg-card/95 p-4 text-center">
            <p id="wait-game-reply" className="font-semibold">
              {labels.replyTitle}
            </p>
            <p id="wait-game-reply-text" className="text-sm text-secondary-foreground">
              {labels.replyText}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button ref={toReply} type="button" size="small" onClick={reply.onToReply}>
                {labels.toReply}
              </Button>
              <Button type="button" size="small" variant="secondary" onClick={reply.onResume}>
                {labels.resume}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
