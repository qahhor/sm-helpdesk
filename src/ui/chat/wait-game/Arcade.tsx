'use client';

import { ChevronLeft, ChevronUp, Coins, Gamepad2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { cn } from '@/ui/cn';
import { fillText, type WaitGameLabels } from './labels';
import { readPlay, writePlay } from './round';
import { catalog, earn, REWARD, restoreStore, type Store } from './store';
import { Storefront } from './Storefront';
import { GameArt } from './GameArt';

const games = {
  sort: lazy(() => import('./OrderSort')),
  chess: lazy(() => import('./ChessGame')),
  delivery: lazy(() => import('./Delivery')),
  memory: lazy(() => import('./Memory')),
  maze: lazy(() => import('./Warehouse')),
  numbers: lazy(() => import('./NumbersGame')),
};
const Shop = lazy(() => import('./Shop'));
const order = ['sort', 'chess', 'delivery', 'memory', 'shop', 'maze', 'numbers'] as const;
type Pick = (typeof order)[number];

const PICK = 'hub:wait-game-pick';
const SHOP = 'hub:wait-game-store-v1';

function readPick(): Pick | null {
  try {
    const name = window.sessionStorage.getItem(PICK);
    return order.find((id) => id === name) ?? null;
  } catch {
    return null;
  }
}

const readStore = () => restoreStore(readPlay(SHOP, true));

export default function Arcade({ labels, paused, close }: { labels: WaitGameLabels; paused: boolean; close: () => void }) {
  const [pick, setPick] = useState(readPick);
  const [store, setStore] = useState(readStore);
  const [prize, setPrize] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const titles = { sort: labels.gameSort, chess: labels.gameChess, delivery: labels.delivery, memory: labels.memory,
    shop: labels.shop, maze: labels.maze, numbers: labels.numbers };

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === SHOP || event.key === null) setStore(readStore());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  useEffect(() => {
    if (!prize) return;
    const timeout = window.setTimeout(() => setPrize(false), 2500);
    return () => window.clearTimeout(timeout);
  }, [prize]);

  function update(change: (state: Store) => Store) {
    if (paused) return;
    const next = change(readStore());
    writePlay(SHOP, next, true);
    setStore(next);
  }

  function win() {
    if (paused) return;
    update(earn);
    setPrize(true);
  }

  function choose(next: Pick | null) {
    if (paused) return;
    setPick(next);
    setPrize(false);
    try {
      if (next) window.sessionStorage.setItem(PICK, next);
      else window.sessionStorage.removeItem(PICK);
    } catch {
      // Вкладке недоступно хранилище.
    }
    requestAnimationFrame(() => (next ? menu : active).current?.focus({ preventScroll: true }));
  }

  const Game = pick && pick !== 'shop' ? games[pick] : null;
  return (
    <div data-game-screen={pick ?? 'menu'}>
      <div className="flex items-center gap-1 bg-header p-1.5 text-header-foreground">
        {pick ? (
          <button ref={menu} type="button" onClick={() => choose(null)} data-games-menu="" aria-label={labels.allGames} title={labels.allGames}
            className="flex min-h-control-small min-w-0 grow items-center gap-1 rounded-control pe-1 text-start text-xs font-semibold hover:bg-header-foreground/10">
            <ChevronLeft aria-hidden className="size-5 shrink-0" />{titles[pick]}
          </button>
        ) : (
          <h3 className="flex min-w-0 grow items-center gap-2 ps-2 text-sm font-semibold">
            <Gamepad2 aria-hidden className="size-5 text-logo-sky" />{labels.allGames}
          </h3>
        )}
        <button type="button" data-wallet={store.coins} title={labels.shop} aria-label={fillText(labels.wallet, { n: store.coins })}
          onClick={() => choose('shop')} className="inline-flex min-h-control-small shrink-0 items-center rounded-control px-1 text-xs font-bold hover:bg-piece-white/10">
          <span aria-live="polite" className={cn('inline-flex items-center gap-1 rounded-chip bg-piece-white/10 px-2 py-1.5 tabular-nums text-board-last-light', prize && 'bg-label-green-bg text-label-green-fg')}>
            <Coins aria-hidden className="size-4" />
            {prize ? '+' + REWARD : store.coins}
            <span className="sr-only">{fillText(labels.wallet, { n: store.coins })}</span>
          </span>
        </button>
        <button type="button" aria-label={labels.hide} title={labels.hide} className="grid size-control-small shrink-0 place-items-center rounded-control hover:bg-header-foreground/10" onClick={close}>
          <ChevronUp className="size-5" aria-hidden />
        </button>
      </div>
      <div className="min-h-48 p-2.5">
        {pick === null ? (
          <div role="group" aria-label={labels.gamePick} className="grid grid-cols-2 gap-2">
            {order.map((key, index) => (
              <button type="button" key={key} ref={index === 0 ? active : undefined} data-wait-game-pick={key} aria-label={titles[key]}
                onClick={() => choose(key)}
                className={cn('group flex min-w-0 flex-col justify-start overflow-hidden rounded-control border border-border bg-card text-start text-xs font-semibold hover:border-primary focus-visible:ring-2 focus-visible:ring-ring',
                  key === 'shop' && 'col-span-2 flex-row items-center bg-selected text-selected-foreground')}>
                {key === 'shop' ? (
                  <>
                    <span className="w-2/5 shrink-0"><Storefront store={store} /></span>
                    <span className="flex flex-col gap-1 px-3 py-1">
                      <span className="text-sm font-bold">{titles[key]}</span>
                      <span className="text-label font-medium">{fillText(labels.collection, { n: store.owned.length, total: catalog.length })}</span>
                    </span>
                  </>
                ) : (
                  <>
                    <GameArt game={key} />
                    <span className="flex grow items-center px-2 py-2">{titles[key]}</span>
                  </>
                )}
              </button>
            ))}
            <p className="col-span-2 text-center text-xs text-secondary-foreground">{fillText(labels.earnCoins, { n: REWARD })}</p>
          </div>
        ) : (
          <Suspense fallback={<p role="status" className="text-sm text-secondary-foreground">{labels.loading}</p>}>
            {Game ? <Game labels={labels} paused={paused} onWin={win} /> : <Shop labels={labels} store={store} update={update} games={() => choose(null)} />}
          </Suspense>
        )}
      </div>
    </div>
  );
}
