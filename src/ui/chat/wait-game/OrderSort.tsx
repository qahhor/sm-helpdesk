'use client';

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { fillText, type WaitGameLabels } from './labels';
import { CAPACITY, deal, isSolved, kindsOf, LEVEL_KINDS, move, parseShelves, type Shelves, SPARE_SHELVES } from './order-sort';

// Экран головоломки "Сборка заказа" (план GAME1, шаг 4; решение 0440). Грузится отдельным куском только по кнопке
// "Поиграть" (WaitGame.tsx). Оформление Smartup: токены слоя 2, шрифт портала, Тез из пакета бренда через TezMark.
// Тез неподвижен (ТЗ 8.13: движение только пока он готовит ответ): меняется лишь поза - основной Тез или "Вираж",
// когда нужно внимание (ход нельзя сделать, пришёл ответ). Один крупный Тез в игре. Пошаговая игра без движения:
// пауза ничего не ломает. Полки - кнопки с подписью для экранного диктора, стрелки переходят между полками, фраза
// Теза объявляется живой областью. Товар отличается и цветом, и значком.

type Game = { level: number; shelves: Shelves; moves: number };
type Pose = 'main' | 'virazh';

/** Партия на время вкладки: свернули панель или перезагрузили страницу - игра продолжается с того же места. */
const GAME_KEY = 'hub:wait-game';
/** Лучший результат уровня на устройстве (меньше ходов - лучше). */
const BEST_KEY = 'hub:wait-game-best-';
/** Хранилище недоступно (запрет в рамке): партия живёт в памяти страницы. */
let memory: Game | null = null;

const newGame = (level: number): Game => ({ level, shelves: deal(kindsOf(level)), moves: 0 });

function loadGame(): Game {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(GAME_KEY) ?? 'null') as { level?: unknown; shelves?: unknown; moves?: unknown } | null;
    const shelves = parseShelves(saved?.shelves);
    if (shelves) {
      // Уровень не меньше того, что следует из числа полок: запись с чужим уровнем не ломает игру.
      const byShelves = (LEVEL_KINDS as readonly number[]).indexOf(shelves.length - SPARE_SHELVES) + 1;
      const level = Math.max(byShelves, Number.isInteger(saved?.level) ? (saved?.level as number) : 1);
      return { level, shelves, moves: Number.isInteger(saved?.moves) ? (saved?.moves as number) : 0 };
    }
  } catch {
    // испорченная запись: новая партия
  }
  return memory ?? newGame(1);
}

function saveGame(game: Game): void {
  memory = game;
  try {
    window.sessionStorage.setItem(GAME_KEY, JSON.stringify(game));
  } catch {
    // память страницы уже обновлена
  }
}

function readBest(level: number): number {
  try {
    const value = Number(window.localStorage.getItem(`${BEST_KEY}${level}`));
    return Number.isInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function writeBest(level: number, moves: number): void {
  try {
    window.localStorage.setItem(`${BEST_KEY}${level}`, String(moves));
  } catch {
    // без лучшего результата игра та же
  }
}

/** Цвет товара: пары меток статуса из токенов, в тёмной теме свои значения. */
const KIND_STYLE = [
  'border-label-green-fg/25 bg-label-green-bg text-label-green-fg',
  'border-label-orange-fg/25 bg-label-orange-bg text-label-orange-fg',
  'border-label-blue-fg/25 bg-label-blue-bg text-label-blue-fg',
  'border-label-purple-fg/25 bg-label-purple-bg text-label-purple-fg',
  'border-label-teal-fg/25 bg-label-teal-bg text-label-teal-fg',
] as const;

/** Значки товаров: чай, сок, вода, йогурт, печенье. Линии цвета товара, рисунок свой для игры. */
const KIND_ICON: readonly ReactNode[] = [
  <>
    <path d="M5 9h11v4a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z" />
    <path d="M16 10h1a2.5 2.5 0 0 1 0 5h-1.5" />
    <path d="M9 3.5v2.5M12 3.5v2.5" />
    <path d="M4 21h14" />
  </>,
  <>
    <path d="M7 9l2-4h6l2 4v11H7z" />
    <path d="M7 9h10" />
    <path d="M13 5l1.5-3h2.5" />
    <path d="M10 14h4" />
  </>,
  <>
    <path d="M10 2h4v3l2 3v12a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V8l2-3z" />
    <path d="M8 13c1.3 1 2.7 1 4 0s2.7-1 4 0" />
  </>,
  <>
    <path d="M5 5h14v3H5z" />
    <path d="M6.5 8l1.5 12h8l1.5-12" />
    <path d="M9.5 13h5" />
  </>,
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9 9h.01M14.5 8.5h.01M15.5 13.5h.01M10 15h.01M12 11.5h.01" />
  </>,
];

function Item({ kind, lifted = false, small = false }: { kind: number; lifted?: boolean; small?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex aspect-square max-w-full items-center justify-center rounded-control border motion-safe:transition-transform',
        small ? 'size-6' : 'size-10',
        KIND_STYLE[kind],
        lifted && '-translate-y-1.5 shadow-card',
      )}
    >
      <svg viewBox="0 0 24 24" className="size-3/5 fill-none stroke-current stroke-2" strokeLinecap="round" strokeLinejoin="round">
        {KIND_ICON[kind]}
      </svg>
    </span>
  );
}

// Встроенный стиль запрещён политикой CSP (pnpm check, правило inline-style): ширина шкалы и число колонок стеллажа
// берутся готовыми классами по числу полок уровня.
const PROGRESS: Record<number, readonly string[]> = {
  4: ['w-0', 'w-1/4', 'w-2/4', 'w-3/4', 'w-full'],
  5: ['w-0', 'w-1/5', 'w-2/5', 'w-3/5', 'w-4/5', 'w-full'],
};
const COLUMNS: Record<number, string> = { 6: 'grid-cols-6', 7: 'grid-cols-7' };

/** Сколько верхних товаров одного вида уйдёт с полки за один ход. */
function topRun(shelf: number[]): number {
  let run = 0;
  for (let i = shelf.length - 1; i >= 0 && shelf[i] === shelf[shelf.length - 1]; i--) run++;
  return run;
}

/** Пришёл ответ: пауза с кнопками "К ответу" и "Доиграть". null - игра идёт. */
export type Reply = { onToReply: () => void; onResume: () => void } | null;

export default function OrderSort({ labels, reply }: { labels: WaitGameLabels; reply: Reply }) {
  const [game, setGame] = useState(loadGame);
  const [best, setBest] = useState(() => readBest(game.level));
  const [selected, setSelected] = useState<number | null>(null);
  const [history, setHistory] = useState<Shelves[]>([]);
  const [tez, setTez] = useState<{ pose: Pose; line: string }>({ pose: 'main', line: labels.rules });
  const shelfRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const toReply = useRef<HTMLButtonElement | null>(null);
  const kinds = [labels.kind0, labels.kind1, labels.kind2, labels.kind3, labels.kind4];
  const total = game.shelves.length - SPARE_SHELVES;
  const solved = isSolved(game.shelves);
  const done = game.shelves.filter((shelf) => shelf.length === CAPACITY && isSolved([shelf])).length;
  const lastLevel = game.level >= LEVEL_KINDS.length;
  const paused = reply !== null;

  useEffect(() => {
    if (paused) toReply.current?.focus();
  }, [paused]);

  const update = (next: Game) => {
    setGame(next);
    saveGame(next);
  };

  const describe = (shelf: number[], index: number) =>
    shelf.length === 0
      ? fillText(labels.shelfEmpty, { n: index + 1 })
      : fillText(labels.shelf, { n: index + 1, items: shelf.map((kind) => kinds[kind]).join(', '), top: kinds[shelf[shelf.length - 1] as number] ?? '' });

  const tap = (index: number) => {
    if (solved) return;
    const shelf = game.shelves[index] ?? [];
    if (selected === null) {
      if (shelf.length === 0) return;
      setSelected(index);
      setTez({ pose: 'main', line: fillText(labels.pick, { kind: kinds[shelf[shelf.length - 1] as number] ?? '' }) });
      return;
    }
    if (selected === index) return setSelected(null);
    const next = move(game.shelves, selected, index);
    setSelected(null);
    if (!next) return setTez({ pose: 'virazh', line: labels.blocked });
    setHistory((all) => [...all, game.shelves]);
    const moves = game.moves + 1;
    update({ ...game, shelves: next, moves });
    if (isSolved(next)) {
      if (best === 0 || moves < best) {
        writeBest(game.level, moves);
        setBest(moves);
      }
      return setTez({ pose: 'main', line: fillText(labels.solved, { count: moves }) });
    }
    const target = next[index] as number[];
    const finished = target.length === CAPACITY && isSolved([target]);
    setTez({ pose: 'main', line: finished ? fillText(labels.shelfDone, { kind: kinds[target[0] as number] ?? '' }) : labels.good });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    shelfRefs.current[(index + step + game.shelves.length) % game.shelves.length]?.focus();
  };

  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((all) => all.slice(0, -1));
    setSelected(null);
    update({ ...game, shelves: previous, moves: game.moves + 1 });
    setTez({ pose: 'main', line: labels.undone });
  };

  const start = (level: number) => {
    setHistory([]);
    setSelected(null);
    setBest(readBest(level));
    update(newGame(level));
    setTez({ pose: 'main', line: labels.rules });
    shelfRefs.current[0]?.focus();
  };

  const chip = 'rounded-chip border border-border bg-card px-2.5 py-0.5 text-secondary-foreground';
  return (
    <div className="flex flex-col gap-3" data-wait-game-level={game.level}>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="rounded-chip bg-selected px-2.5 py-0.5 font-semibold text-selected-foreground">{fillText(labels.level, { n: game.level })}</span>
        <span className={chip} data-wait-game-moves={game.moves}>
          {fillText(labels.moves, { count: game.moves })}
        </span>
        {best > 0 && <span className={chip}>{fillText(labels.best, { count: best })}</span>}
      </div>

      {/* Тез с подсказкой: поза меняется по событию, сам он неподвижен. */}
      <div className="flex items-center gap-1">
        <TezMark size={64} {...(paused || tez.pose === 'virazh' ? { pose: 'virazh' as const } : {})} className="-m-2.75" />
        <p className="flex min-h-11 flex-1 flex-col justify-center rounded-card border border-border bg-card px-3 py-2 text-sm" aria-live="polite">
          <span className="text-xs font-semibold text-muted-foreground">{labels.tez}</span>
          <span data-wait-game-line="">{paused ? labels.replyTez : tez.line}</span>
        </p>
      </div>

      <div className="flex items-center gap-2 text-xs text-secondary-foreground">
        <span>{labels.progress}</span>
        <span className="h-2 flex-1 overflow-hidden rounded-chip bg-border" role="progressbar" aria-label={labels.progress} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <span className={cn('block h-full rounded-chip bg-nav-active motion-safe:transition-all', PROGRESS[total]?.[done])} />
        </span>
        <span>{fillText(labels.progressOf, { done, total })}</span>
      </div>

      <div className="relative flex flex-col gap-3">
        <div
          className={cn('grid gap-1.5 rounded-card border border-border bg-card px-1.5 pt-2', COLUMNS[game.shelves.length])}
          role="group"
          aria-label={labels.rack}
        >
          {game.shelves.map((shelf, index) => {
            const full = shelf.length === CAPACITY && isSolved([shelf]);
            const target = selected !== null && selected !== index && move(game.shelves, selected, index) !== null;
            const lift = selected === index ? topRun(shelf) : 0;
            return (
              <button
                key={index}
                ref={(node) => {
                  shelfRefs.current[index] = node;
                }}
                type="button"
                data-shelf={index}
                aria-pressed={selected === index}
                aria-label={describe(shelf, index)}
                onClick={() => tap(index)}
                onKeyDown={(event) => onKeyDown(event, index)}
                className={cn(
                  'relative flex min-h-48 flex-col-reverse items-center gap-1 rounded-control px-0.5 pb-3 pt-5 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring',
                  // Планка полки снизу.
                  'after:absolute after:inset-x-0.5 after:bottom-1 after:h-1 after:rounded-chip after:bg-input',
                  selected === index && 'bg-selected shadow-primary-ring',
                  target && 'ring-2 ring-primary/40',
                  full && 'bg-success-bg after:bg-success',
                )}
              >
                {full && (
                  <span aria-hidden className="absolute top-0.5 text-sm font-bold text-success">
                    ✓
                  </span>
                )}
                {shelf.map((kind, position) => (
                  <Item key={position} kind={kind} lifted={position >= shelf.length - lift} />
                ))}
              </button>
            );
          })}
        </div>

        {solved ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="small" onClick={() => start(game.level + 1)}>
              {lastLevel ? labels.reset : labels.next}
            </Button>
            <Button type="button" size="small" variant="secondary" onClick={() => start(game.level)}>
              {labels.retry}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="small" disabled={history.length === 0} onClick={undo}>
              {labels.undo}
            </Button>
            <Button type="button" variant="secondary" size="small" onClick={() => start(game.level)}>
              {labels.reset}
            </Button>
          </div>
        )}

        <ul className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs text-secondary-foreground" aria-hidden>
          {kinds.slice(0, total).map((name, kind) => (
            <li key={kind} className="flex items-center gap-1.5">
              <Item kind={kind} small />
              {name}
            </li>
          ))}
        </ul>

        {reply && (
          <div role="alertdialog" aria-labelledby="wait-game-reply" aria-describedby="wait-game-reply-text" className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-card bg-card/95 p-4 text-center">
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
