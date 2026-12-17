'use client';

import { Check, Package, RotateCcw } from 'lucide-react';
import { useEffect } from 'react';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { GameNote } from './GameNote';
import { goods, Item } from './Item';
import { fillText } from './labels';
import { deck, flip, memoryWon, type Pairs, validPairs } from './pairs';
import { type RoundProps, useRound } from './round';

const fresh = (size = 6): Pairs => ({ cards: deck(size), open: [], found: [], moves: 0 });

export default function Memory({ labels, paused, onWin }: RoundProps) {
  const [game, setGame] = useRound('pairs', fresh, validPairs);
  const { open, cards, found, moves } = game;
  const names = goods(labels);
  const won = memoryWon(game);
  const missed = open.length === 2;
  const size = cards.length / 2;

  useEffect(() => {
    if (paused || !missed) return;
    const timeout = window.setTimeout(() => setGame((state) => ({ ...state, open: [] })), 950);
    return () => window.clearTimeout(timeout);
  }, [missed, paused, setGame]);

  function choose(i: number) {
    if (paused || won) return;
    const next = flip(game, i);
    if (memoryWon(next)) onWin();
    setGame(next);
  }

  return (
    <div className="flex flex-col gap-3">
      <GameNote labels={labels} caption={fillText(labels.pairCount, { n: found.length / 2, total: size })} attention={false} won={won}
        line={won ? fillText(labels.pairsWon, { n: moves }) : missed ? labels.missed : open.length ? labels.findMatch : labels.pairsRules} />
      <div className="mx-auto grid w-full max-w-104 grid-cols-4 gap-1.5" role="group" aria-label={labels.memory}>
        {cards.map((kind, i) => {
          const matched = found.includes(i);
          const visible = matched || open.includes(i);
          return (
            <button key={i} type="button" data-card={i} aria-pressed={visible} aria-disabled={matched || missed || open.includes(i)}
              aria-label={fillText(labels.cardName, { n: i + 1, name: visible ? names[kind]! : labels.covered }) + (matched ? ', ' + labels.matched : '')}
              onClick={() => choose(i)}
              className={cn('relative grid aspect-square min-h-control-small place-items-center rounded-control border-b-4 outline-none motion-safe:transition-transform focus-visible:ring-2 focus-visible:ring-ring',
                visible ? 'border-input bg-card-soft shadow-hairline' : 'border-header bg-linear-to-tr from-header to-primary text-piece-white hover:brightness-110 motion-safe:active:scale-95',
                matched && 'border-nav-active bg-label-green-bg')}>
              {visible ? <Item kind={kind} /> : (
                <span aria-hidden className="grid size-4/5 place-items-center rounded-control border border-dashed border-piece-white/30">
                  <Package className="size-1/2 text-board-light" />
                </span>
              )}
              {matched && <Check aria-hidden className="absolute end-0.5 top-0.5 size-3.5 text-label-green-fg" />}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold tabular-nums">{fillText(labels.moves, { count: moves })}</span>
        <Button size="small" variant={won ? 'primary' : 'secondary'} className="text-xs" onClick={() => setGame(fresh(won ? 8 : size))}>
          <RotateCcw aria-hidden className="size-4" />
          {won && size === 6 ? labels.next : labels.shuffle}
        </Button>
      </div>
    </div>
  );
}
