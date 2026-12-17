'use client';

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, CircleDashed, Forklift, Package } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { cn } from '@/ui/cn';
import { cleared, depot, type Direction, directions, push, replay, solveDepot } from './depot';
import { GameNote } from './GameNote';
import { fillText } from './labels';
import { isLevel, type RoundProps, useRound } from './round';
import { RoundControls } from './RoundControls';

type Walk = { level: number; steps: Direction[] };
const fresh = (level = 0): Walk => ({ level, steps: [] });
const valid = ({ level, steps }: Walk) => isLevel(level, depot.length) && replay(level, steps) !== null;

const keys = [
  { code: 'ArrowLeft', delta: directions.left, icon: ArrowLeft, title: 'leftStep' },
  { code: 'ArrowUp', delta: directions.up, icon: ArrowUp, title: 'upStep' },
  { code: 'ArrowDown', delta: directions.down, icon: ArrowDown, title: 'downStep' },
  { code: 'ArrowRight', delta: directions.right, icon: ArrowRight, title: 'rightStep' },
] as const;

export default function Warehouse({ labels, paused, onWin }: RoundProps) {
  const [{ level, steps }, setWalk] = useRound('depot', fresh, valid);
  const [hint, setHint] = useState<Direction | null>(null);
  const [warning, setWarning] = useState('');
  const pad = useRef<HTMLDivElement>(null);
  const floor = depot[level]!;
  const state = replay(level, steps)!;
  const won = cleared(floor, state);
  const next = keys.find((key) => key.delta === hint);

  function update(walk: Walk) {
    setWarning('');
    setHint(null);
    setWalk(walk);
  }

  function step(delta: Direction) {
    if (paused || won) return;
    const moved = push(floor, state, delta);
    if (!moved) return setWarning(labels.pushBlocked);
    if (cleared(floor, moved)) onWin();
    update({ level, steps: [...steps, delta] });
  }

  function suggest() {
    const delta = solveDepot(floor, state)?.[0];
    if (!delta) return setWarning(labels.deadEnd);
    setWarning('');
    setHint(delta);
    pad.current?.querySelector<HTMLButtonElement>('[data-step="' + delta + '"]')?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    const key = keys.find((item) => item.code === event.key);
    if (!key || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    step(key.delta);
  }

  const line = won ? labels.depotWon : warning || (next ? fillText(labels.stepHint, { dir: labels[next.title] }) : labels.depotRules);
  return (
    <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      <GameNote labels={labels} won={won} attention={!!warning} line={line} caption={fillText(labels.depotLevel, { n: level + 1, total: depot.length })} />
      <div className="flex justify-between text-xs font-semibold tabular-nums">
        <span>{fillText(labels.crates, { n: state.boxes.filter((i) => floor.goals.includes(i)).length, total: floor.goals.length })}</span>
        <span>{fillText(labels.moves, { count: steps.length })}</span>
      </div>
      <div className="mx-auto grid w-full max-w-80 grid-cols-6 gap-0.5 rounded-card bg-header p-1.5" role="group" aria-label={labels.maze}>
        {Array.from({ length: 36 }, (_, i) => {
          const wall = floor.walls.includes(i);
          const player = i === state.player;
          const box = state.boxes.includes(i);
          const goal = floor.goals.includes(i);
          const direction = keys.find((key) => key.delta === i - state.player);
          const label = wall ? labels.wall : player ? labels.forklift : box ? labels.box : labels.empty;
          return (
            <button key={i} type="button" data-cell={i} tabIndex={player ? 0 : -1} disabled={wall}
              aria-label={fillText(labels.cell, { row: Math.floor(i / 6) + 1, col: i % 6 + 1, name: label + (goal ? ', ' + labels.goal : '') })}
              onClick={() => direction && step(direction.delta)}
              className={cn('relative grid aspect-square min-w-0 place-items-center rounded-control bg-board-light text-piece-black outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                wall && 'border-b-4 border-piece-black/40 bg-linear-to-br from-primary/70 to-header',
                box && 'border-b-4 border-piece-black/20 bg-board-last-dark', goal && box && 'bg-nav-active',
                goal && !box && 'bg-board-last-light', direction && 'hover:brightness-90', direction && hint === direction.delta && 'ring-3 ring-inset ring-primary')}>
              {player ? <Forklift aria-hidden className="size-4/5 fill-logo-sky" /> : box ? <Package aria-hidden className="size-4/5" />
                : goal ? <CircleDashed aria-hidden className="size-2/3" /> : wall ? <span aria-hidden className="h-1 w-2/3 rounded-chip bg-piece-white/20" /> : null}
              {box && goal && <Check aria-hidden className="absolute end-0 top-0 size-4 rounded-chip bg-piece-white" />}
            </button>
          );
        })}
      </div>
      {!won && (
        <div ref={pad} className="grid grid-cols-4 gap-1.5">
          {keys.map(({ delta, icon: Icon, title }) => (
            <button type="button" key={delta} data-step={delta} aria-label={labels[title]} onClick={() => step(delta)}
              className={cn('grid min-h-control-small place-items-center rounded-control border border-input bg-card-soft text-foreground hover:bg-selected', hint === delta && 'bg-primary text-primary-foreground')}>
              <Icon aria-hidden className="size-5" />
            </button>
          ))}
        </div>
      )}
      <RoundControls labels={labels} reset={() => update(fresh(level))} hint={suggest} undo={steps.length ? () => update({ level, steps: steps.slice(0, -1) }) : undefined}
        next={won ? () => update(fresh((level + 1) % depot.length)) : undefined} />
    </div>
  );
}
