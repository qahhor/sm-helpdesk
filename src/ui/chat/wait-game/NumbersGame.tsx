'use client';

import { Check, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/ui/cn';
import { GameNote } from './GameNote';
import { goods, Item } from './Item';
import { fillText } from './labels';
import { basket, priceHint, prices, type Receipt, targetChoices } from './numbers';
import { isLevel, type RoundProps, uniqueIndices, useRound } from './round';
import { RoundControls } from './RoundControls';

type Checkout = { level: number; receipt: Receipt; chosen: number[] };
const fresh = (level = 0): Checkout => ({ level, receipt: prices(level), chosen: [] });
function valid({ level, receipt, chosen }: Checkout) {
  const values = receipt.items;
  if (!isLevel(level, 3) || values.length !== (level ? 8 : 6) || !uniqueIndices(chosen, values.length)) return false;
  if (!uniqueIndices(values, 60) || values.includes(0)) return false;
  const solution = targetChoices(receipt);
  return solution.length === 1 && solution[0]?.length === level + 2;
}

export default function NumbersGame({ labels, paused, onWin }: RoundProps) {
  const [{ receipt, chosen, level }, setGame] = useRound('numbers', fresh, valid);
  const [hint, setHint] = useState<number | undefined>();
  const total = basket(receipt, chosen);
  const left = receipt.target - total;
  const won = left === 0;
  const names = goods(labels);
  const line = won ? labels.exact : hint !== undefined
    ? fillText(chosen.includes(hint) ? labels.removeItem : labels.addItem, { name: names[hint]!, n: receipt.items[hint]! })
    : left < 0 ? fillText(labels.over, { n: -left }) : labels.numbersRules;

  function update(next: Checkout) {
    if (paused) return;
    setHint(undefined);
    setGame(next);
  }

  function pick(index: number) {
    if (won || paused) return;
    const next = chosen.includes(index) ? chosen.filter((i) => i !== index) : [...chosen, index];
    if (basket(receipt, next) === receipt.target) onWin();
    update({ receipt, chosen: next, level });
  }

  return (
    <div className="flex flex-col gap-3">
      <GameNote labels={labels} won={won} attention={left < 0} line={line} caption={fillText(labels.level, { n: level + 1 })} />
      <div className="rounded-card bg-linear-to-tr from-header to-primary px-3 py-2.5 text-header-foreground">
        <div className="flex items-center gap-2 border-b border-dashed border-piece-white/40 pb-2">
          <ReceiptText aria-hidden className="size-6 shrink-0 text-board-light" />
          <span className="grow text-xs font-semibold">{labels.totalDue}</span>
          <strong className="text-lg tabular-nums">{receipt.target}</strong>
        </div>
        <div className="flex flex-wrap justify-between gap-1 pt-2 text-xs font-semibold tabular-nums" aria-live="polite">
          <span>{fillText(labels.subtotal, { n: total })}</span>
          <span className="text-board-last-light">{fillText(left < 0 ? labels.extra : labels.left, { n: Math.abs(left) })}</span>
        </div>
      </div>
      <div role="group" aria-label={labels.numbers} className={cn('grid gap-2', level ? 'grid-cols-4' : 'grid-cols-3')}>
        {receipt.items.map((price, i) => {
          const selected = chosen.includes(i);
          return (
            <button type="button" key={i} data-price={price} aria-label={fillText(labels.productPrice, { name: names[i]!, n: price })}
              aria-pressed={selected} disabled={won} onClick={() => pick(i)}
              className={cn('relative flex min-w-0 flex-col items-center gap-1 rounded-control border border-border bg-card-soft p-1.5 text-sm font-semibold tabular-nums hover:border-primary',
                selected && 'border-primary bg-selected text-selected-foreground', hint === i && 'ring-2 ring-warning')}>
              <Item kind={i} />{price}
              {selected && <Check aria-hidden className="absolute end-0 top-0 size-4 rounded-chip bg-primary text-primary-foreground" />}
            </button>
          );
        })}
      </div>
      <RoundControls labels={labels} reset={() => update({ level, receipt, chosen: [] })} hint={() => setHint(priceHint(receipt, chosen))}
        undo={chosen.length ? () => pick(chosen.at(-1)!) : undefined} next={won ? () => update(fresh((level + 1) % 3)) : undefined} />
    </div>
  );
}
