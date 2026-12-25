'use client';

import { useRef, useState } from 'react';
import { formatPercent } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { parseEvaluation } from '@/lib/metrics-evaluation';
import { Input } from '@/ui/components/input';

export function Evaluation({labels,locale}:{labels:Record<string,string>;locale:string}) {
  const seq=useRef(0);
  const [result,setResult]=useState<ReturnType<typeof parseEvaluation>|undefined>();
  return <details className="min-w-0 rounded-card border border-border bg-card p-4 text-sm" data-eval>
    <summary className="cursor-pointer font-medium text-link">{labels.bench}</summary>
    <p className="my-3 text-secondary-foreground">{labels.benchText}</p>
    <div className="grid min-w-0 gap-3 tablet:grid-cols-2">
      <label className="min-w-0">{labels.benchSource}<Input maxLength={60}/></label>
      <label className="min-w-0">{labels.benchDate}<Input type="date"/></label>
      <label className="min-w-0">{labels.benchSet}<Input type="file" accept=".json" onChange={async event=>{
        const token=++seq.current;
        const file=event.currentTarget.files?.[0];
        setResult(undefined);
        if(!file)return;
        try {
          const report=file.size>4000000?null:parseEvaluation(JSON.parse(await file.text()));
          if(token===seq.current)setResult(report);
        } catch {
          if(token===seq.current)setResult(null);
        }
      }}/></label>
    </div>
    <div role="status" className="mt-3 flex flex-col gap-2">
      {result===null&&<p className="text-destructive">{labels.benchFail}</p>}
      {result?.demo&&<strong>{labels.demo}</strong>}
      {result?.rows.map((r,i)=><div key={i} className="flex flex-wrap justify-between gap-2 border-t border-border pt-2">
        <span>{r.locale.toUpperCase()} {labels[r.name]}</span>
        <strong className="tabular-nums">{r.total?formatPercent(r.n/r.total,locale as Locale):labels.none} · {r.n} / {r.total}</strong>
      </div>)}
    </div>
  </details>;
}
