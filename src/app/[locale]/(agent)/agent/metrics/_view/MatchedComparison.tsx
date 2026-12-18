import { metricsText } from './load';
import type { Labels, Report } from './KnowledgeDashboard';

export async function MatchedComparison({c,l}:{c:Report['compare'];l:Labels}){
  const {format,share}=await metricsText();
  const n=(x:number)=>format.number(x,{signDisplay:'exceptZero',maximumFractionDigits:1});
  return <>
      <div data-comparison className="grid gap-2 rounded-control bg-selected p-3 text-selected-foreground">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <h3 className="font-semibold">{l.match}</h3>
          {c.points!==null&&<strong className="text-figure tabular-nums">{n(c.points)} <span className="text-sm">{l.points}</span></strong>}
        </div>
        {c.points===null?<p>{c.blocked?l.blocked:l.nomatch}</p>:<>
          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <span>{l.linked} · <b>{share(c.rate)}</b></span>
            <span>{l.without} · <b>{share(c.reference)}</b></span>
          </div>
          <dl className="grid grid-cols-2 gap-3 border-y border-border py-2">
            {[[l.observed,c.tickets],[l.estimate,c.expectedTickets]].map(([title,value])=>
              <div key={title} className="grid content-between gap-1">
                <dt>{title}</dt><dd className="text-base font-semibold tabular-nums">{format.number(Number(value),{maximumFractionDigits:1})}</dd>
              </div>)}
          </dl>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>{l.matched} · {c.matched} / {c.linked}</span>
            <span>{l.control} · {c.base}</span>
            <span>{l.groups} · {c.groups}</span>
          </div>
        </>}
        <details><summary className="cursor-pointer font-medium hover:underline">{l.method}</summary><p className="pt-2">{l.evidence}</p><p className="pt-2">{l.formula}</p></details>
      </div>
      <p className="text-sm text-secondary-foreground">{l.caution}</p>
  </>;
}
