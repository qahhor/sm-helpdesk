import { ArrowRight, Lightbulb, RotateCcw, Undo2 } from 'lucide-react';
import { Button } from '@/ui/components/button';
import type { WaitGameLabels } from './labels';

type Props = {
  labels: WaitGameLabels;
  undo?: () => void;
  reset: () => void;
  hint?: () => void;
  next?: () => void;
};

export function RoundControls({ labels, undo, reset, hint, next }: Props) {
  return (
    <div className="flex items-center gap-2">
      {!next && (
        <Button size="small" variant="secondary" className="w-control-small px-0" disabled={!undo} onClick={undo} aria-label={labels.undo} title={labels.undo}>
          <Undo2 aria-hidden className="size-5" />
        </Button>
      )}
      <Button size="small" className="min-w-0 grow gap-1 px-2 text-xs" onClick={next ?? hint} disabled={!next && !hint}>
        {next ? <>{labels.next}<ArrowRight aria-hidden className="size-4" /></> : <><Lightbulb aria-hidden className="size-4" />{labels.chessHint}</>}
      </Button>
      <Button size="small" variant="secondary" className="w-control-small px-0" onClick={reset} aria-label={labels.restart} title={labels.restart}>
        <RotateCcw aria-hidden className="size-5" />
      </Button>
    </div>
  );
}
