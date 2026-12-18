import { ArrowLeft, ArrowUpRight, BookOpen, MessageSquareText } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { TicketRef } from '@/ui/components/TicketRef';
import { MatchedComparison } from './MatchedComparison';
import { metricsText } from './load';
import type { Labels, Report, Url } from './KnowledgeDashboard';

const link='inline-flex min-h-control items-center gap-1 text-sm font-medium text-link hover:underline';
const muted='text-sm text-secondary-foreground';

export async function KnowledgeCases({r,detail:d,l,url,moduleName}:{
  r:Report;detail:NonNullable<Report['detail']>;l:Labels;url:Url;moduleName:(id:string|null)=>string;
}){
  const {none,share}=await metricsText();
  const {article:a,stats:s}=d;
  const focus:Record<string,string|number>=a?{article:a.number}:{gap:r.args.gap!};
  const href=(cases:number,outcome=r.args.outcome)=>url({...focus,cases,outcome},'kb-cases');
  const ratio=(n:number,total:number)=>total?n+' / '+total+' · '+share(100*n/total):none;
  const m=a?.metrics;
  const figures=[
    [l.repeated,ratio(s.repeated,s.eligible)],[l.extra,s.tickets],[l.reopened,s.reopened],[l.pending,s.awaiting],
  ];
  const recent=m?[
    [l.views,m.views],[l.votes,ratio(m.ratingsUp,m.ratingsUp+m.ratingsDown)],
    [l.helped,ratio(m.helpedInSuggest,m.shown)],[l.afterReading,m.ticketsAfterReading],
  ]:[];
  return <section id="kb-detail" data-knowledge-detail className="grid min-w-0 scroll-mt-20 gap-3 rounded-card border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <Link className={link} href={url({},a?'kb-articles':'kb-report')}><ArrowLeft aria-hidden className="size-4"/>{l.close}</Link>
      {a&&<Link className={link} href={'/agent/solutions/'+a.number+'?locale='+a.locale}>{l.open}<ArrowUpRight className="size-4" aria-hidden/></Link>}
    </div>
    <h2 className="flex items-center gap-2 text-base font-semibold">
      <BookOpen className="size-5 shrink-0 text-link" aria-hidden/>
      {a?<span lang={a.locale}>№{a.number} · {a.title}</span>:moduleName(d.module)+' · '+d.language.toUpperCase()}
    </h2>
    <dl className="grid min-w-0 grid-cols-2 gap-3 rounded-control bg-selected p-3 text-selected-foreground tablet:grid-cols-4">
      {figures.map(([key,value])=><div className="grid content-between gap-1" key={key}><dt>{key}</dt>
        <dd className="text-base font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    {d.comparison&&<MatchedComparison c={d.comparison} l={l}/>}
    {a&&<>
      <p className={muted}>{l.versions}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {Object.entries(a.languages).map(([lang,state])=><Link key={lang} className={link} href={'/agent/solutions/'+a.number+'?locale='+lang}>
          {lang.toUpperCase()} · {l[state]}<ArrowUpRight className="size-4 shrink-0" aria-hidden/></Link>)}
        {!!a.absent&&<span>{l.noCopy} · {a.absent}</span>}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {Object.entries(a.channels).map(([key,count])=><span key={key}>{l[key]} · <b>{count}</b></span>)}
      </div>
      {m&&<div className="rounded-control bg-card-soft p-3">
        <h3 className="mb-2 font-semibold">{l.recent}</h3>
        <dl className="grid gap-x-6 gap-y-2 tablet:grid-cols-2">
          {recent.map(([key,value])=><div key={key} className="flex flex-wrap items-baseline justify-between gap-x-2">
            <dt className={muted}>{key}</dt><dd data-after-reading={key===l.afterReading?true:undefined} className="font-semibold tabular-nums">{value}</dd>
          </div>)}
        </dl>
      </div>}
    </>}
    <h3 id="kb-cases" className="flex scroll-mt-20 items-center gap-2 font-semibold">
      <MessageSquareText aria-hidden className="size-4 text-link"/>{l.cases} · {d.total}
    </h3>
    <nav aria-label={l.cases} className="flex flex-wrap gap-1">
      {(['all','repeat','pending','reopened'] as const).map(k=><Link key={k} href={href(1,k)} data-outcome={k}
        aria-current={k===r.args.outcome?'page':undefined} prefetch={false}
        className={cn(link,'rounded-control px-3',k===r.args.outcome&&'bg-selected font-semibold text-selected-foreground')}>{l[k]}</Link>)}
    </nav>
    {!d.total&&<p className={muted}>{none}</p>}
    {d.items.map(o=><div key={o.number} data-origin className="grid gap-2 border-t border-border py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <TicketRef number={Number(o.number)}/>
        <span className={muted}>{moduleName(o.module)} · {o.language.toUpperCase()} · {l[o.tez?'tez':'human']}</span>
        {o.reopened&&<strong>{l.reopened}</strong>}
      </div>
      {!!o.channels.length&&<span className={muted}>{o.channels.map(k=>l[k]).join(' · ')}</span>}
      {!o.following.length?<span>{l[o.state]}</span>:<div className="flex flex-wrap gap-x-4 gap-y-1">
        {o.following.map(t=><span key={t.number} className="inline-flex items-center gap-2">{l[t.confirmed?'repeat':'pending']}<TicketRef number={Number(t.number)}/></span>)}
      </div>}
    </div>)}
    {d.pages>1&&<nav className="flex flex-wrap items-center justify-center gap-4">
      {d.page>1&&<Link className={link} href={href(d.page-1)}>{l.back}</Link>}
      <span>{d.page} / {d.pages}</span>
      {d.page<d.pages&&<Link className={link} data-next href={href(d.page+1)}>{l.next}</Link>}
    </nav>}
  </section>;
}
