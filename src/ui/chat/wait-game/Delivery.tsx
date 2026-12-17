'use client';

import { Check, Truck } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/ui/cn';
import { GameNote } from './GameNote';
import { fillText } from './labels';
import { isLevel, type RoundProps, uniqueIndices, useRound } from './round';
import { RoundControls } from './RoundControls';
import { city, col, routeCost, routePlan, row } from './route';

type Trip = { level: number; visits: number[] };
const fresh = (level = 0): Trip => ({ level, visits: [] });
const valid = ({ level, visits }: Trip) => isLevel(level, city.length) && uniqueIndices(visits, 30) && visits.every((v) => city[level]!.slice(1).includes(v));
const x = (cell: number) => 25 + col(cell) * 50;
const y = (cell: number) => 25 + row(cell) * 50;

/** Та же сетка, что в расчёте расстояния. За перекрёстками кварталы, скверы и дома. */
function Streets({ path }: { path: number[] }) {
  const road = path.map((p, i) => i ? 'H' + x(p) + 'V' + y(p) : 'M' + x(p) + ' ' + y(p)).join(' ');
  return (
    <svg aria-hidden viewBox="0 0 300 250" preserveAspectRatio="none" className="absolute inset-0 size-full bg-board-light">
      {Array.from({ length: 20 }, (_, i) => (
        <g key={i} transform={`translate(${32 + (i % 5) * 50} ${32 + Math.floor(i / 5) * 50})`}>
          <rect width="36" height="36" rx="7" className={i % 3 ? 'fill-logo-sky/40' : 'fill-nav-active/35'} />
          {i % 3 ? (
            <g className="fill-piece-white">
              <path d="M5 12L14 6H29V19H18V29H5Z" className="fill-piece-black/15" />
              <path d="M5 9L14 4H29V16H16V27H5Z" />
              <path d="M5 9L14 4H29V9Z" className="fill-logo-sky" />
              <rect x="20" y="20" width="10" height="9" rx="2" />
            </g>
          ) : (
            <g className="fill-logo-green">
              <circle cx="13" cy="11" r="7" /><circle cx="25" cy="20" r="6" />
              <circle cx="12" cy="24" r="5" /><path d="M6 15h14M17 26h14" className="stroke-piece-black/20 stroke-2" />
            </g>
          )}
        </g>
      ))}
      <path d="M0 25H300M0 75H300M0 125H300M0 175H300M0 225H300M25 0V250M75 0V250M125 0V250M175 0V250M225 0V250M275 0V250"
        strokeDasharray="4 5" className="stroke-board-hint/20" />
      <path d={road} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" className="fill-none stroke-piece-black" />
      <path d={road} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" className="fill-none stroke-nav-active" />
    </svg>
  );
}

export default function Delivery({ labels, paused, onWin }: RoundProps) {
  const [{ level, visits }, setTrip] = useRound<Trip>('delivery', fresh, valid);
  const [help, setHelp] = useState(false);
  const stops = city[level]!;
  const base = stops[0]!;
  const path = [base, ...visits];
  const length = routeCost(path);
  const goal = routeCost([base, ...routePlan(stops, [])]);
  const complete = path.length === stops.length;
  const won = complete && length === goal;
  const plan = help ? routePlan(stops, visits) : [];
  const blocked = !won && (complete || (help && routeCost([base, ...plan]) > goal));
  const hint = help && !blocked && !won ? plan[visits.length] : undefined;
  const change = (next: Trip) => {
    if (paused) return;
    setHelp(false);
    setTrip(next);
  };
  const visit = (cell: number) => {
    if (paused || path.includes(cell)) return;
    if (path.length + 1 === stops.length && routeCost([...path, cell]) === goal) onWin();
    change({ level, visits: [...visits, cell] });
  };
  const line = won ? labels.routeWon : blocked ? labels.routeLong : hint !== undefined
    ? fillText(labels.routeHint, { n: stops.indexOf(hint) }) : labels.routeRules;

  return (
    <div className="flex flex-col gap-3">
      <GameNote labels={labels} line={line} won={won} attention={blocked} caption={fillText(labels.district, { n: level + 1 })} />
      <div className="flex flex-wrap justify-between gap-1 text-xs font-semibold tabular-nums">
        <span>{fillText(labels.delivered, { n: visits.length, total: stops.length - 1 })}</span>
        <span className={cn(length > goal && 'text-label-orange-fg')}>{fillText(labels.distance, { n: length, goal })}</span>
      </div>
      <div role="group" aria-label={labels.delivery} className="relative mx-auto grid w-full max-w-104 grid-cols-6 overflow-hidden rounded-card">
        <Streets path={path} />
        {Array.from({ length: 30 }, (_, cell) => {
          const id = stops.indexOf(cell);
          const done = path.includes(cell);
          const current = path.at(-1) === cell;
          const title = id ? fillText(labels.stopName, { n: id }) : labels.warehouse;
          return (
            <div key={cell} className="relative grid aspect-square place-items-center">
              {id >= 0 && (
                <button type="button" data-stop={id} aria-label={title} disabled={done} aria-pressed={done}
                  onClick={() => visit(cell)} className="grid size-full place-items-center rounded-control focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-board-hint">
                  <span className={cn('grid size-8 place-items-center rounded-control border-2 border-piece-white bg-header text-sm font-bold text-header-foreground shadow-card motion-safe:transition-transform',
                    !done && 'hover:scale-110', done && !current && 'bg-nav-active text-piece-black',
                    current && 'bg-primary', cell === hint && 'ring-3 ring-warning')}>
                    {current ? <Truck aria-hidden className="size-5" /> : done ? <Check aria-hidden className="size-4" /> : id}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>
      <RoundControls labels={labels} undo={visits.length ? () => change({ level, visits: visits.slice(0, -1) }) : undefined}
        hint={() => setHelp(true)} reset={() => change(fresh(level))} next={won ? () => change(fresh((level + 1) % city.length)) : undefined} />
    </div>
  );
}
