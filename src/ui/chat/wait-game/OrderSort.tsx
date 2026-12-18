'use client';

import { ArrowDown, CalendarDays, Check, Lightbulb, RotateCcw, Undo2 } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { goods, Item } from './Item';
import type { RoundProps } from './round';
import { GameNote } from './GameNote';
import { fillText } from './labels';
import { CAPACITY, dailyOrder, deal, findSolution, type Game, HISTORY_LIMIT, isSolved, kindsOf, LEVEL_KINDS, move, parseGame, SPARE_SHELVES } from './order-sort';

// У обычной партии и заказа дня разные полки, история и рекорды. В памяти и на устройстве храним только последний день.
const GAME_KEY = 'hub:wait-game';
const DAY_KEY = 'hub:wait-game-day';
const PICK_KEY = 'hub:wait-game-daily';
const BEST_KEY = 'hub:wait-game-best-';
const memory = new Map<string, string>();

function read(key: string, permanent = false) {
  try {
    return (permanent ? window.localStorage : window.sessionStorage).getItem(key) ?? memory.get(key);
  } catch {
    return memory.get(key);
  }
}

function write(key: string, value: string, permanent = false) {
  memory.set(key, value);
  try {
    (permanent ? window.localStorage : window.sessionStorage).setItem(key, value);
  } catch {
    // В рамке хранилище может быть недоступно. Партия остаётся в памяти страницы.
  }
}

function today() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

function newGame(level: number, date: string): Game {
  return { level, shelves: date ? dailyOrder(date) : deal(kindsOf(level)), moves: 0, history: [] };
}

function loadGame(date: string): Game {
  try {
    const saved = JSON.parse(read(date ? DAY_KEY : GAME_KEY) ?? 'null');
    const game = parseGame(saved);
    if (game && (!date || saved.date === date)) return game;
  } catch {
    // Повреждённую запись заменит новая раскладка.
  }
  return newGame(date ? LEVEL_KINDS.length : 1, date);
}

function bestFor(level: number, date: string) {
  const value = read(BEST_KEY + (date ? 'day' : level), true);
  const count = Number(date ? value?.startsWith(date + '/') && value.slice(date.length + 1) : value);
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

export default function OrderSort({ labels, paused, onWin }: RoundProps) {
  const [date, setDate] = useState(() => read(PICK_KEY) === '1' ? today() : '');
  const [game, setGame] = useState(() => loadGame(date));
  const [best, setBest] = useState(() => bestFor(game.level, date));
  const [record, setRecord] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [hint, setHint] = useState<number | null>(null);
  const [line, setLine] = useState(labels.rules);
  const shelfRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const kinds = goods(labels);
  const total = game.shelves.length - SPARE_SHELVES;
  const solved = isSolved(game.shelves);
  const done = game.shelves.filter((shelf) => shelf.length === CAPACITY && isSolved([shelf])).length;

  // Сохраняем также самую первую раскладку до хода и после переключения режима.
  useEffect(() => {
    write(date ? DAY_KEY : GAME_KEY, JSON.stringify({ ...game, date }));
  }, [date, game]);

  const clearPick = () => {
    setSelected(null);
    setHint(null);
  };
  const showHint = () => {
    const step = findSolution(game.shelves)?.[0];
    clearPick();
    if (!step) return setLine(labels.deadEnd);
    setSelected(step.from);
    setHint(step.to);
    setLine(fillText(labels.sortHint, { from: step.from + 1, to: step.to + 1 }));
    shelfRefs.current[step.to]?.focus();
  };

  const tap = (index: number) => {
    if (paused || solved) return;
    const shelf = game.shelves[index]!;
    if (selected === null) {
      if (!shelf.length) return;
      setSelected(index);
      return setLine(fillText(labels.pick, { kind: kinds[shelf.at(-1)!]! }));
    }
    clearPick();
    if (selected === index) return setLine(labels.rules);
    const next = move(game.shelves, selected, index);
    if (!next) return setLine(labels.blocked);
    const moves = game.moves + 1;
    setGame({ ...game, shelves: next, moves, history: [...game.history, game.shelves].slice(-HISTORY_LIMIT) });
    if (isSolved(next)) {
      onWin();
      if (!best || moves < best) {
        write(BEST_KEY + (date ? 'day' : game.level), date ? date + '/' + moves : String(moves), true);
        setBest(moves);
        setRecord(true);
      }
      return;
    }
    const target = next[index]!;
    setLine(isSolved([target]) ? fillText(labels.shelfDone, { kind: kinds[target[0]!]! }) : labels.good);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    shelfRefs.current[(index + step + game.shelves.length) % game.shelves.length]?.focus();
  };

  const undo = () => {
    const shelves = game.history.at(-1);
    if (!shelves || paused) return;
    clearPick();
    setGame({ ...game, shelves, history: game.history.slice(0, -1), moves: Math.max(0, game.moves - 1) });
    setLine(labels.undone);
  };

  const start = (nextDate: string, next = loadGame(nextDate)) => {
    clearPick();
    setRecord(false);
    setBest(bestFor(next.level, nextDate));
    setGame(next);
    setDate(nextDate);
    write(PICK_KEY, nextDate ? '1' : '0');
    setLine(labels.rules);
  };
  const level = fillText(labels.level, { n: game.level });
  const reset = () => start(date, newGame(game.level, date));
  const change = () => start(date ? '' : today());
  const caption = record ? labels.record : date ? labels.daily : level;

  return (
    <div className="flex flex-col gap-2.5" data-wait-game-level={game.level}>
      <div className="flex flex-wrap items-center justify-between gap-x-1 text-xs font-semibold tabular-nums">
        <div className="flex flex-wrap gap-2">
          <span data-wait-game-moves={game.moves}>{fillText(labels.moves, { count: game.moves })}</span>
          {best > 0 && <span className="text-label-green-fg">{fillText(labels.best, { count: best })}</span>}
        </div>
        <Button type="button" variant="ghost" size="small" className="gap-1 px-1.5 text-xs text-link" onClick={change}>
          <CalendarDays aria-hidden className="size-4" />{date ? labels.practice : labels.daily}
        </Button>
      </div>
      <GameNote labels={labels} caption={caption} won={solved} attention={line === labels.blocked || line === labels.deadEnd}
        line={solved ? fillText(labels.solved, { count: game.moves }) : line} />
      <div className="flex items-center gap-2 text-xs font-medium">
        <span>{labels.progress}</span>
        <div role="progressbar" aria-label={labels.progress} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="flex grow gap-1">
          {kinds.slice(0, total).map((name, i) => <span key={name} className={cn('h-1.5 grow rounded-chip motion-safe:transition-colors', i < done ? 'bg-nav-active' : 'bg-border')} />)}
        </div>
        <span className="font-semibold tabular-nums">{fillText(labels.progressOf, { done, total })}</span>
      </div>
      <div role="group" aria-label={labels.rack} className={cn('grid gap-1 rounded-card bg-linear-to-br from-header to-board-hint p-1.5', total === 4 ? 'grid-cols-6' : 'grid-cols-7')}>
        {game.shelves.map((shelf, index) => {
          const full = shelf.length === CAPACITY && isSolved([shelf]);
          const target = selected !== null && move(game.shelves, selected, index) !== null;
          const picked = selected === index;
          const describe = shelf.length === 0 ? fillText(labels.shelfEmpty, { n: index + 1 })
            : fillText(labels.shelf, { n: index + 1, items: shelf.map((kind) => kinds[kind]).join(', '), top: kinds[shelf.at(-1)!]! });
          return (
            <button type="button" key={index} data-shelf={index} aria-pressed={picked} aria-label={describe}
              ref={(node) => { shelfRefs.current[index] = node; }}
              onClick={() => tap(index)} onKeyDown={(event) => onKeyDown(event, index)}
              className={cn('flex min-w-0 flex-col items-center gap-1 rounded-control bg-piece-white/10 p-0.5 pb-1.5 text-header-foreground outline-none hover:bg-piece-white/20 focus-visible:ring-2 focus-visible:ring-piece-white',
                full && 'bg-nav-active/25', picked && 'bg-logo-sky/30 ring-2 ring-logo-sky',
                target && 'bg-nav-active/20 ring-1 ring-inset ring-nav-active', hint === index && 'bg-nav-active/40 ring-2 ring-nav-active')}>
              <span aria-hidden className="flex h-5 items-center text-xs font-semibold">
                {full ? <Check className="size-4 text-nav-active" /> : index + 1}
                {target && <ArrowDown className="size-3 text-nav-active" />}
              </span>
              {Array.from({ length: CAPACITY }, (_, pos) => {
                const slot = CAPACITY - 1 - pos;
                const kind = shelf[slot];
                const lifted = picked && kind !== undefined && shelf.slice(slot).every((item) => item === kind);
                return (
                  <span key={slot} className={cn('grid aspect-square w-full max-w-11 place-items-center rounded-control motion-safe:transition-transform',
                    kind === undefined && 'border border-dashed border-piece-white/20', lifted && 'motion-safe:-translate-y-1 shadow-card')}>
                    {kind !== undefined && <Item kind={kind} />}
                  </span>
                );
              })}
              <span aria-hidden className={cn('h-1 w-full rounded-chip', full ? 'bg-nav-active' : 'bg-piece-white/30')} />
            </button>
          );
        })}
      </div>
      {solved ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="small" className="grow" onClick={date ? change : () => start('', newGame(Math.min(game.level + 1, LEVEL_KINDS.length), ''))}>
            {date ? labels.practice : game.level === LEVEL_KINDS.length ? labels.reset : labels.next}
          </Button>
          <Button type="button" size="small" variant="secondary" className="grow" onClick={reset}>{labels.retry}</Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button type="button" variant="secondary" size="small" aria-label={labels.undo} title={labels.undo} className="w-control-small px-0" disabled={!game.history.length} onClick={undo}>
            <Undo2 aria-hidden className="size-5" />
          </Button>
          <Button type="button" size="small" className="grow gap-1.5 px-2 text-xs" onClick={showHint}>
            <Lightbulb aria-hidden className="size-4" />{labels.chessHint}
          </Button>
          <Button type="button" variant="secondary" size="small" aria-label={date ? labels.restart : labels.reset} title={date ? labels.restart : labels.reset} className="w-control-small px-0" onClick={reset}>
            <RotateCcw aria-hidden className="size-5" />
          </Button>
        </div>
      )}
    </div>
  );
}
