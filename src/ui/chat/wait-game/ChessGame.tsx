'use client';

import { ArrowRight, Check, Grid3x3, Lightbulb, RotateCcw, SkipForward, Undo2, X } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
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
import type { RoundProps } from './round';
import { GameNote } from './GameNote';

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
  const fallback: Saved = memory ?? { mode: 'puzzle', puzzle: freshPuzzle(0), game: freshGame() };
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
      (puzzle.done === true ? puzzle.left === 0 && statusOf(parseFen(puzzle.fen)!) === 'checkmate' : puzzle.left === 1 || puzzle.left === 2);
    const gameOk =
      game !== undefined &&
      typeof game.fen === 'string' &&
      parseFen(game.fen) !== null &&
      Array.isArray(game.history) &&
      game.history.every((fen) => typeof fen === 'string' && parseFen(fen) !== null);
    return {
      mode: raw.mode === 'game' ? 'game' : 'puzzle',
      puzzle: puzzleOk ? { ...puzzle, done: puzzle.done === true } : fallback.puzzle,
      game: gameOk ? { ...game, history: game.history.slice(-HISTORY_LIMIT), done: game.done === true } : fallback.game,
    };
  } catch {
    return fallback;
  }
}

function save(saved: Saved): void {
  memory = saved;
  try {
    window.sessionStorage.setItem(STATE_KEY, JSON.stringify(saved));
  } catch {
    // память страницы уже обновлена
  }
}

let solvedMemory: number[] = [];

function readSolved(): number[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(SOLVED_KEY) ?? '[]') as unknown;
    return Array.isArray(value) ? [...new Set(value.filter((index): index is number => Number.isInteger(index) && index >= 0 && index < CHESS_PUZZLES.length))] : [];
  } catch {
    return solvedMemory;
  }
}

function writeSolved(solved: number[]): void {
  solvedMemory = solved;
  try {
    window.localStorage.setItem(SOLVED_KEY, JSON.stringify(solved));
  } catch {
    // без счётчика задачи те же
  }
}

// У фигур общий постамент и светлый блик. У каждой свой силуэт даже на узкой доске.
const SHAPES: Record<string, ReactNode> = {
  p: <path d="M13 33Q13 29 18 24L17 21H28L27 24Q32 29 32 33ZM15 21Q14 19 18 18A7.5 7.5 0 1 1 27 18Q31 19 30 21Z" />,
  r: <path d="M10 6H16V11H20V6H25V11H29V6H35V16L31 20V29L34 33H11L14 29V20L10 16Z" />,
  n: <path d="M10 33Q11 27 20 19L12 23L7 21L8 17L16 9L17 4L21 7L26 4L26 8Q36 12 35 33Z" />,
  b: <>
    <path d="M12 33L17 26Q5 19 22.5 6Q40 19 28 26L33 33Z" />
    <circle cx="22.5" cy="5" r="2.5" />
  </>,
  q: <>
    <path d="M13 33L8 13L16 21L16 9L21 19L22.5 6L25 19L30 9L29 21L37 13L32 33Z" />
    {[[8,12],[16,8],[22.5,5],[30,8],[37,12]].map(([cx, cy]) => <circle key={cx} cx={cx} cy={cy} r="2" />)}
  </>,
  k: <>
    <path d="M22.5 3V13M18 7H27" className="stroke-3" />
    <path d="M12 33L13 29Q3 18 10 14Q15 11 19 16Q18 12 22.5 10Q27 12 26 16Q30 11 35 14Q42 18 32 29L33 33Z" />
  </>,
};

const ENGRAVING: Record<string, string> = {
  p: 'M17 22H28',
  r: 'M12 16H33M15 20H30M15 29H30',
  n: 'M18 13h1M10 19h1M26 13Q32 20 30 28M11 32Q17 30 24 31',
  b: 'M23 18L27 12M17 25H28M16 29H29',
  q: 'M13 26Q22 23 32 26M14 30Q22 27 31 30',
  k: 'M13 28Q22 24 32 28M19 16L22.5 24L26 16',
};

function Piece({ piece }: { piece: string }) {
  const white = colorOf(piece) === 'w';
  const type = piece.toLowerCase();
  return (
    <svg viewBox="0 0 45 45" aria-hidden strokeLinecap="round" strokeLinejoin="round" className="relative z-raised size-full motion-safe:transition-transform">
      <ellipse cx="23" cy="39" rx="17" ry="3.5" className="fill-piece-black/20" />
      <g className={cn('stroke-piece-black stroke-2', white ? 'fill-piece-white' : 'fill-piece-black')}>
        {SHAPES[type]}
        <path d="M8 39L10 35Q11 33 14 33H31Q34 33 35 35L37 39Z" />
      </g>
      <path d={ENGRAVING[type]} className={cn('fill-none stroke-2', white ? 'stroke-piece-black' : 'stroke-piece-white')} />
      <path d="M12 36H32" className={cn('stroke-2', white ? 'stroke-board-dark' : 'stroke-board-light/60')} />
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

export default function Chess({ labels, paused, onWin }: RoundProps) {
  const [saved, setSaved] = useState(loadSaved);
  const [solved, setSolved] = useState(readSolved);
  const [selected, setSelected] = useState<number | null>(null);
  const [last, setLast] = useState<Move | null>(null);
  const [hint, setHint] = useState<number | null>(null);
  const [focus, setFocus] = useState(52);
  const [hintTarget, setHintTarget] = useState<number | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [tez, setTez] = useState<{ pose: Pose; line: string }>(() => ({ pose: 'main', line: introLine(saved) }));
  const squares = useRef<(HTMLButtonElement | null)[]>([]);
  const mode = saved.mode;
  const current = mode === 'puzzle' ? saved.puzzle : saved.game;
  const position = parseFen(current.fen) as Position;
  const puzzle = CHESS_PUZZLES[saved.puzzle.index];
  const busy = !current.done && position.turn === 'b';

  function introLine(state: Saved): string {
    if (state.mode === 'game') {
      const board = parseFen(state.game.fen)!;
      if (state.game.done) return resultLine(board);
      return board.turn === 'b' ? labels.chessBlack : labels.chessGameRules;
    }
    if (state.puzzle.done) return labels.chessSolved;
    if (parseFen(state.puzzle.fen)?.turn === 'b') return labels.chessRight;
    const moves = CHESS_PUZZLES[state.puzzle.index]?.moves ?? 1;
    if (moves === 2 && state.puzzle.left === 1) return labels.chessToPlay;
    return moves === 1 ? labels.chessRules1 : labels.chessRules2;
  }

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
    setMapOpen(false);
    setHintTarget(null);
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

  function resultLine(board: Position) {
    const status = statusOf(board);
    if (status === 'checkmate') return board.turn === 'b' ? labels.chessWin : labels.chessLose;
    return status === 'stalemate' ? labels.chessStalemate : labels.chessDraw;
  }

  const finishGame = (after: Position, state: Saved): boolean => {
    if (statusOf(after) === 'play') return false;
    update({ ...state, game: { ...state.game, done: true } });
    const line = resultLine(after);
    if (after.turn === 'b' && statusOf(after) === 'checkmate') onWin();
    setTez({ pose: line === labels.chessLose ? 'virazh' : 'main', line });
    return true;
  };

  // Очередь определяется позицией. При смене режима и на паузе отменяем только таймер:
  // если на доске ход чёрных, после возврата запланируем его заново.
  const respond = useEffectEvent(() => {
    if (paused || !busy || mapOpen) return;
    const answer = mode === 'puzzle' ? bestDefence(position, saved.puzzle.left) : botMove(position);
    if (!answer) {
      if (mode === 'puzzle') openPuzzle(saved.puzzle.index);
      else finishGame(position, saved);
      return;
    }
    const after = makeMove(position, answer);
    const fen = toFen(after);
    const move = moveText(position, answer);
    setLast(answer);
    if (mode === 'puzzle') {
      update({ ...saved, puzzle: { ...saved.puzzle, fen } });
      return setTez({ pose: 'main', line: fillText(labels.chessReply, { move }) });
    }
    const next = { ...saved, game: { ...saved.game, fen } };
    if (finishGame(after, next)) return;
    update(next);
    const check = inCheck(after);
    setTez({ pose: check ? 'virazh' : 'main', line: fillText(check ? labels.chessBotCheck : labels.chessBot, { move }) });
  });

  useEffect(() => {
    if (!busy || paused || mapOpen) return;
    const timer = window.setTimeout(() => respond(), BOT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [busy, paused, mapOpen, mode, current.fen]);

  const playPuzzle = (move: Move) => {
    const left = saved.puzzle.left;
    if (!forcesMate(position, move, left)) return setTez({ pose: 'virazh', line: labels.chessNotMate });
    const after = makeMove(position, move);
    setLast(move);
    setHint(null);
    setHintTarget(null);
    if (statusOf(after) === 'checkmate') {
      update({ ...saved, puzzle: { ...saved.puzzle, fen: toFen(after), left: 0, done: true } });
      onWin();
      if (!solved.includes(saved.puzzle.index)) {
        const next = [...solved, saved.puzzle.index];
        setSolved(next);
        writeSolved(next);
      }
      return setTez({ pose: 'main', line: labels.chessSolved });
    }
    const state: Saved = { ...saved, puzzle: { ...saved.puzzle, fen: toFen(after), left: left - 1 } };
    update(state);
    setTez({ pose: 'main', line: labels.chessRight });
  };

  const playGame = (move: Move) => {
    const after = makeMove(position, move);
    const text = moveText(position, move);
    const state: Saved = { ...saved, game: { fen: toFen(after), history: [...saved.game.history, saved.game.fen].slice(-HISTORY_LIMIT), done: false } };
    setLast(move);
    if (finishGame(after, state)) return;
    update(state);
    setTez({ pose: 'main', line: fillText(labels.chessThinking, { move: capital(text) }) });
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
    if (selected === square) {
      setSelected(null);
      return setTez({ pose: 'main', line: introLine(saved) });
    }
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
    if (hint === key.from) {
      setHintTarget(key.to);
      setSelected(key.from);
      setFocus(key.to);
      squares.current[key.to]?.focus();
      return setTez({ pose: 'main', line: fillText(labels.chessHintMove, { from: squareName(key.from), to: squareName(key.to) }) });
    }
    setSelected(null);
    setHint(key.from);
    setFocus(key.from);
    squares.current[key.from]?.focus();
    setTez({ pose: 'main', line: fillText(labels.chessHintLine, { square: squareName(key.from) }) });
  };

  const targets = selected === null ? [] : legalMoves(position).filter((move) => move.from === selected).map((move) => move.to);
  const king = inCheck(position) ? position.board.indexOf(position.turn === 'w' ? 'K' : 'k') : -1;
  const isPuzzle = mode === 'puzzle';
  const total = CHESS_PUZZLES.length;
  const labelFor = (index: number) => fillText(labels.chessPuzzle, { n: index + 1, total });
  const kind = (moves?: number) => moves === 2 ? labels.chessMate2 : labels.chessMate1;
  const caption = isPuzzle ? (solved.length === total && current.done ? labels.chessComplete : kind(puzzle?.moves)) : labels.tez;
  const segment = (active: boolean) => cn('min-h-control-small rounded-control px-2 text-xs font-semibold', active ? 'bg-selected text-selected-foreground' : 'text-secondary-foreground hover:bg-card-soft');

  return (
    <div className="flex flex-col gap-2" data-wait-game-chess={mode}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <div role="group" aria-label={labels.chessMode} className="flex gap-0.5">
          <button type="button" aria-pressed={isPuzzle} className={segment(isPuzzle)} onClick={() => switchMode('puzzle')}>{labels.chessPuzzles}</button>
          <button type="button" aria-pressed={!isPuzzle} className={segment(!isPuzzle)} onClick={() => switchMode('game')}>{labels.chessGame}</button>
        </div>
        {isPuzzle ? (
          <Button type="button" size="small" variant="ghost" aria-label={labels.chessMap} aria-expanded={mapOpen} title={labels.chessMap}
            className="gap-1 px-1.5 text-xs text-link" onClick={() => setMapOpen(!mapOpen)}>
            {mapOpen ? <X aria-hidden className="size-4" /> : <Grid3x3 aria-hidden className="size-4" />}
            {fillText(labels.chessSolvedCount, { count: solved.length })}
          </Button>
        ) : (
          <span className="pe-1 text-xs font-semibold tabular-nums">{fillText(labels.chessMoveNo, { n: position.full })}</span>
        )}
      </div>

      {mapOpen ? (
        <div role="group" aria-label={labels.chessMap} className="flex flex-col gap-2">
          {[1, 2].map((moves) => (
            <div key={moves}>
              <p className="mb-1 text-xs font-semibold text-secondary-foreground">{kind(moves)}</p>
              <div className="grid grid-cols-5 gap-1">
                {CHESS_PUZZLES.map((item, index) => {
                  if (item.moves !== moves) return null;
                  const done = solved.includes(index);
                  const active = index === saved.puzzle.index;
                  return (
                    <button key={index} type="button" aria-current={active ? 'step' : undefined}
                      aria-label={labelFor(index) + (done ? ', ' + labels.chessDone : '')}
                      onClick={() => active ? setMapOpen(false) : openPuzzle(index)}
                      className={cn('relative min-h-control-small rounded-control text-sm font-semibold tabular-nums hover:ring-1 hover:ring-ring',
                        done ? 'bg-label-green-bg text-label-green-fg' : 'bg-card-soft', active && 'ring-2 ring-inset ring-primary')}>
                      {index + 1}
                      {done && <Check aria-hidden className="absolute end-1 top-1 size-3" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <GameNote labels={labels} caption={caption} attention={tez.pose === 'virazh'} won={current.done && (isPuzzle || tez.line === labels.chessWin)} line={tez.line} />
          {isPuzzle && (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium" data-wait-game-puzzle={saved.puzzle.index}>{labelFor(saved.puzzle.index)}</span>
              <span aria-hidden className="flex grow gap-px">
                {CHESS_PUZZLES.map((item, index) => (
                  <span key={item.fen} className={cn('h-1.5 flex-1 rounded-chip', solved.includes(index) ? 'bg-nav-active' : index === saved.puzzle.index ? 'bg-primary' : 'bg-border')} />
                ))}
              </span>
            </div>
          )}
          <div className="mx-auto w-full max-w-104 rounded-card bg-header pb-1 pe-2 ps-1 pt-2 text-header-foreground">
            <div className="flex">
              <div aria-hidden className="grid w-4 shrink-0 grid-rows-8 place-items-center text-label font-medium">
                {Array.from('87654321', (rank) => <span key={rank}>{rank}</span>)}
              </div>
              <div role="group" aria-label={labels.chessBoard} className="grid min-w-0 grow grid-cols-8 overflow-hidden rounded-control">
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
                        'relative grid aspect-square min-w-0 place-items-center bg-linear-to-br from-piece-white/10 to-piece-black/5 outline-none focus-visible:z-raised-focus focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring',
                        light ? 'bg-board-light' : 'bg-board-dark',
                        isLast && (light ? 'bg-board-last-light' : 'bg-board-last-dark'),
                        selected === square && 'bg-nav-active/60 [&>svg]:motion-safe:-translate-y-0.5',
                        hint === square && 'ring-3 ring-inset ring-nav-active',
                        hintTarget === square && 'bg-board-last-dark ring-3 ring-inset ring-board-hint',
                        king === square && 'before:absolute before:inset-1 before:rounded-chip before:bg-warning/70',
                        // Возможный ход: тёмная точка, взятие: кольцо. Цвет board-hint с контрастом 3:1 к обеим клеткам (решение 0462).
                        target && !piece && 'after:absolute after:size-1/4 after:rounded-chip after:bg-board-hint',
                        target && piece && 'after:absolute after:inset-0.5 after:rounded-chip after:border-3 after:border-board-hint',
                      )}
                    >
                      {piece && <Piece piece={piece} />}
                    </button>
                  );
                })}
              </div>
            </div>
            <div aria-hidden className="ms-4 grid h-4 grid-cols-8 place-items-center text-label font-medium">
              {Array.from('abcdefgh', (file) => <span key={file}>{file}</span>)}
            </div>
          </div>
          {isPuzzle ? (
            current.done ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="small" className="grow text-xs" onClick={() => openPuzzle(saved.puzzle.index + 1)}>
                  {labels.chessNext}<ArrowRight aria-hidden className="size-4" />
                </Button>
                <Button type="button" size="small" variant="secondary" className="grow text-xs" onClick={() => openPuzzle(saved.puzzle.index)}>{labels.chessRetry}</Button>
              </div>
            ) : (
              <div className="flex gap-2">
                <Button type="button" size="small" variant="secondary" className="w-control-small px-0" aria-label={labels.chessAgain} title={labels.chessAgain} onClick={() => openPuzzle(saved.puzzle.index)}>
                  <RotateCcw aria-hidden className="size-5" />
                </Button>
                <Button type="button" size="small" className="grow gap-1 px-2 text-xs" disabled={busy} onClick={showHint}>
                  <Lightbulb aria-hidden className="size-4" />{hint === null ? labels.chessHint : labels.chessTarget}
                </Button>
                <Button type="button" size="small" variant="secondary" className="w-control-small px-0" aria-label={labels.chessSkip} title={labels.chessSkip} onClick={() => openPuzzle(saved.puzzle.index + 1)}>
                  <SkipForward aria-hidden className="size-5" />
                </Button>
              </div>
            )
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="small" variant="secondary" className="grow gap-1.5 px-2 text-xs" disabled={busy || saved.game.history.length === 0} onClick={undo}>
                <Undo2 aria-hidden className="size-4" />{labels.undo}
              </Button>
              <Button type="button" size="small" className="grow gap-1.5 px-2 text-xs" onClick={() => reset({ ...saved, game: freshGame() }, labels.chessGameRules)}>
                {labels.chessNew}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
