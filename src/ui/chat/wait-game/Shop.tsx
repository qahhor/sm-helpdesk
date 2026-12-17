'use client';

import { Check, Coins, EyeOff, Moon, Sun } from 'lucide-react';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { GameNote } from './GameNote';
import { fillText, type WaitGameLabels } from './labels';
import { buy, catalog, REWARD, type Store, toggle } from './store';
import { Storefront } from './Storefront';

type Props = {
  labels: WaitGameLabels;
  store: Store;
  update: (change: (state: Store) => Store) => void;
  games: () => void;
};

export default function Shop({ labels, store, update, games }: Props) {
  const names = [labels.flowers, labels.awning, labels.fruit, labels.lights, labels.bike, labels.cat];
  const full = store.owned.length === catalog.length;
  return (
    <div className="flex flex-col gap-2.5">
      <GameNote labels={labels} won={full} attention={false} caption={fillText(labels.collection, { n: store.owned.length, total: catalog.length })}
        line={full ? labels.fullStore : fillText(labels.earnCoins, { n: REWARD })} />
      <div className="relative">
        <Storefront store={store} />
        <button type="button" className="absolute start-1 top-1 grid size-control-small place-items-center rounded-chip bg-header/90 text-header-foreground"
          aria-label={store.night ? labels.day : labels.night} title={store.night ? labels.day : labels.night}
          onClick={() => update((state) => ({ ...state, night: !state.night }))}>
          {store.night ? <Sun className="size-5" /> : <Moon className="size-5" />}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {catalog.map((price, i) => {
          const owned = store.owned.includes(i);
          const active = store.shown.includes(i);
          const title = owned ? (active ? labels.putAway : labels.place) : fillText(labels.buyItem, { n: price });
          return (
            <button type="button" key={i} data-decor={i} disabled={!owned && store.coins < price} aria-pressed={owned ? active : undefined}
              aria-label={names[i] + ', ' + title} title={title} onClick={() => update((state) => owned ? toggle(state, i) : buy(state, i))}
              className={cn('flex min-h-control-small flex-wrap items-center justify-between gap-1 rounded-control border border-input px-2 py-1 text-start text-xs font-semibold disabled:border-border disabled:text-muted-foreground',
                active && 'border-label-green-fg/20 bg-label-green-bg text-label-green-fg', !owned && price <= store.coins && 'bg-selected text-selected-foreground')}>
              {names[i]}
              {owned ? active ? <Check className="size-4" /> : <EyeOff className="size-4" /> : (
                <span className="inline-flex items-center gap-0.5"><Coins aria-hidden className="size-3.5 text-label-orange-fg" />{price}</span>
              )}
            </button>
          );
        })}
      </div>
      <Button size="small" onClick={games}>{labels.play}</Button>
    </div>
  );
}
