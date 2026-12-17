import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import type { WaitGameLabels } from './labels';

export function goods(labels: WaitGameLabels) {
  return [labels.kind0, labels.kind1, labels.kind2, labels.kind3, labels.kind4, labels.honey, labels.grapes, labels.apple];
}

const KIND_STYLE = [
  'bg-label-green-bg text-label-green-fg',
  'bg-label-orange-bg text-label-orange-fg',
  'bg-label-blue-bg text-label-blue-fg',
  'bg-label-purple-bg text-label-purple-fg',
  'bg-label-teal-bg text-label-teal-fg',
  'bg-label-orange-bg text-label-orange-fg',
  'bg-label-purple-bg text-label-purple-fg',
  'bg-label-green-bg text-label-green-fg',
] as const;

// Силуэты упаковок различимы даже без цвета. Белые детали остаются светлыми в обеих темах.
const ART: ReactNode[] = [
  <>
    <path d="M4 13h19v5a9 9 0 0 1-9 9h-1a9 9 0 0 1-9-9z"/>
    <path d="M22 15h3a4 4 0 0 1 0 8h-4M4 29h20" fill="none" stroke="currentColor" strokeWidth="2.5"/>
    <path d="M9 10C9 4 15 3 20 3c0 6-4 9-9 8l6-5z"/>
    <path d="M8 16q0 6 4 7" fill="none" className="stroke-piece-white" strokeWidth="2"/>
  </>,
  <>
    <path d="M6 10l4-6h12l4 6v18H6z"/>
    <path d="M6 10h20v2H6zm4-7h12v2H10z" className="fill-piece-white/80"/>
    <path d="M21 12h5v16h-5z" className="fill-piece-black/20"/>
    <circle cx="14" cy="20" r="4.5" className="fill-piece-white"/>
    <path d="M14 16q0-4 5-3-1 4-5 3" className="fill-logo-green"/>
  </>,
  <>
    <rect x="12" y="2" width="8" height="4" rx="1"/>
    <path d="M12 7h8q0 2 3 5v14q0 4-4 3h-6q-4 1-4-3V12q3-3 3-5z"/>
    <path d="M9 14h14v10H9z" className="fill-piece-white"/>
    <path d="M16 15q6 7 0 7t0-7"/>
    <path d="M12 11h2v2h-2zm0 14h2v2h-2z" className="fill-piece-white/70"/>
  </>,
  <>
    <path d="M5 11h22l-3 16H8z"/>
    <rect x="3" y="6" width="26" height="4" rx="2"/>
    <path d="M7 15q6-3 10 0t9-1l-2 9H8z" className="fill-piece-white"/>
    <circle cx="16" cy="19" r="3"/>
    <path d="M16 16q0-5 5-3-2 4-5 3" className="fill-logo-green"/>
  </>,
  <>
    <path d="M27 17A12 12 0 1 1 15 4q-1 6 5 6 0 6 7 7z"/>
    {[[9,13],[13,22],[15,16],[21,21],[24,6],[28,11]].map(([x,y], i) => (
      <circle key={x} cx={x} cy={y} r="2" className={i < 4 ? 'fill-piece-white' : ''}/>
    ))}
  </>,
  <>
    <path d="M9 11h14l4 7v8l-3 3H8l-3-3v-8z" />
    <rect x="8" y="5" width="16" height="5" rx="2" className="fill-piece-black" />
    <path d="M16 14l6 4v6l-6 3-6-3v-6z" className="fill-piece-white" />
    <path d="M13 20h6v2h-6z" />
  </>,
  <>
    <path d="M16 9Q17 2 25 3Q23 9 16 9M16 9Q14 4 8 4Q9 10 16 9" className="fill-logo-green" />
    {[[9,13],[16,13],[23,13],[12,19],[20,19],[16,25]].map(([x,y]) =>
      <circle key={x + '/' + y} cx={x} cy={y} r="4.5" className="stroke-piece-white" />)}
  </>,
  <>
    <path d="M7 11Q12 7 16 11Q23 6 27 13Q31 19 22 29L16 27L10 29Q0 18 7 11" />
    <path d="M16 10Q14 2 25 3Q21 10 16 10" />
    <path d="M10 14Q7 18 11 22" strokeWidth="2.5" className="fill-none stroke-piece-white" />
  </>,
];

export function Item({ kind }: { kind: number }) {
  return (
    <span aria-hidden className={cn('grid aspect-square w-full max-w-11 place-items-center rounded-control border-b-2 border-current/30 bg-linear-to-b from-piece-white/25 to-transparent', KIND_STYLE[kind])}>
      <svg viewBox="0 0 32 32" className="size-5/6 fill-current" strokeLinecap="round" strokeLinejoin="round">{ART[kind]}</svg>
    </span>
  );
}
