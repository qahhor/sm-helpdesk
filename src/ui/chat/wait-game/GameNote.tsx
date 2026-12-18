import { Trophy } from 'lucide-react';
import { TezMark } from '@/ui/brand/TezMark';
import { cn } from '@/ui/cn';
import type { WaitGameLabels } from './labels';

/** Голос Теза и короткая сводка. Экранный диктор читает только меняющуюся фразу. */
export function GameNote({ labels, line, attention, won, caption }: { labels: WaitGameLabels; line: string; attention: boolean; won: boolean; caption?: string }) {
  return (
    <div className={cn('flex min-h-16 items-center gap-2 rounded-control px-2.5 py-1.5', won ? 'bg-linear-to-r from-label-green-bg to-label-teal-bg' : 'bg-linear-to-r from-selected to-card-soft')}>
      <TezMark size={64} {...(attention ? { pose: 'virazh' as const } : {})} className="-m-2.75 shrink-0" />
      <div className="min-w-0 grow text-sm leading-snug">
        <div className={cn('text-xs font-semibold', won ? 'text-label-green-fg' : 'text-selected-foreground')}>{caption ?? labels.tez}</div>
        <p aria-live="polite" data-wait-game-line="">{line}</p>
      </div>
      {won && <Trophy className="size-7 shrink-0 fill-warning-bg text-label-orange-fg" aria-hidden />}
    </div>
  );
}
