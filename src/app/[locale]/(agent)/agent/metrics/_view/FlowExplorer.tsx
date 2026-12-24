'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';

type Bucket = { label:string; created:number; finished:number; incoming:string; outgoing:string };
type Labels = Record<'created'|'finished'|'select'|'earlier'|'later'|'unit',string>;

export function FlowExplorer({rows,labels,maximum}: {rows:Bucket[];labels:Labels;maximum:string}) {
  const [index,select] = useState(rows.length-1);
  const pos = Math.min(index,rows.length-1);
  const value = rows[pos];
  if (!value) return null;
  const max = Math.max(1,...rows.flatMap(r=>[r.created,r.finished]));
  const description = [value.label,labels.created+' '+value.incoming,labels.finished+' '+value.outgoing].join(' · ');
  return <div className="grid min-w-0 gap-2">
    <div className="flex min-w-0 gap-2">
      <div aria-hidden className="flex flex-col justify-between text-xs text-muted-foreground tabular-nums"><span>{maximum}</span><span>0</span></div>
      <div className="relative min-w-0 grow">
        <div aria-hidden data-flow-chart="" className="flex h-32 min-w-0 border-y border-border">
          {rows.map((row,n)=><div key={row.label}
            className={cn('flex min-w-0 flex-1 items-end justify-center', n===pos && 'bg-selected ring-1 ring-inset ring-primary')}>
            {(['created','finished'] as const).map(key=>
              <progress key={key} value={row[key]} max={max}
                className={cn('h-full w-1/3 max-w-10 appearance-none bg-transparent [&::-webkit-progress-bar]:bg-transparent',
                  key==='created' ? '[&::-moz-progress-bar]:bg-primary [&::-webkit-progress-value]:bg-primary'
                    : '[&::-moz-progress-bar]:bg-label-teal-fg [&::-webkit-progress-value]:bg-label-teal-fg')}/>)}
          </div>)}
        </div>
        {rows.length>1 && <input type="range" min="0" max={rows.length-1} step="1" value={pos}
          className="absolute inset-0 size-full cursor-crosshair appearance-none bg-transparent text-transparent focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:opacity-0"
          aria-label={labels.select} aria-valuetext={description} onChange={e=>select(e.currentTarget.valueAsNumber)}
          onPointerDown={e=>{
            const rect=e.currentTarget.getBoundingClientRect();
            select(Math.min(rows.length-1,Math.max(0,Math.floor((e.clientX-rect.left)*rows.length/rect.width))));
          }}/>}
      </div>
    </div>
    <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
      <span>{rows[0]?.label}</span><span>{labels.unit}</span>{rows.length>1 && <span>{rows.at(-1)?.label}</span>}
    </div>
    <div className="flex min-w-0 items-center justify-between gap-2 rounded-control bg-card-soft p-2">
      {rows.length>1 && <Button aria-label={labels.earlier} variant="ghost" size="icon" disabled={pos===0} onClick={()=>select(pos-1)}>
        <ChevronLeft className="size-4" aria-hidden/>
      </Button>}
      <div aria-live="polite" aria-atomic="true" data-flow-value className="flex min-w-0 grow flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs tabular-nums">
        <strong>{value.label}</strong>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 shrink-0 rounded-chip bg-primary"/>{labels.created} <strong>{value.incoming}</strong></span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 shrink-0 rounded-chip bg-label-teal-fg"/>{labels.finished} <strong>{value.outgoing}</strong></span>
      </div>
      {rows.length>1 && <Button aria-label={labels.later} variant="ghost" size="icon" disabled={pos===rows.length-1} onClick={()=>select(pos+1)}>
        <ChevronRight className="size-4" aria-hidden/>
      </Button>}
    </div>
  </div>;
}
