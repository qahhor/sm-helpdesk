import { ArrowRight, ArrowUpRight, ChartNoAxesColumn, Clock3, ListChecks, MessageCircle, Route, Users } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import type { TezView } from './TezDashboard';

const card='grid min-w-0 gap-3 rounded-card border border-border bg-card p-4';
const heading='flex min-w-0 items-center gap-2 text-base font-semibold';
const icon='size-5 shrink-0 text-link';
const arrow='size-4 shrink-0 text-link';
const caption='text-sm text-secondary-foreground';
const link='inline-flex min-h-control items-center gap-1 font-medium text-link hover:underline';
const line='flex min-h-control flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border py-2';
type Props={v:TezView};
type Focus=NonNullable<TezView['a']['focus']>;

function Meter({value,total,label}:{value:number;total:number;label:string}){
  if(!total)return null;
  return <progress className="h-2 w-full appearance-none overflow-hidden rounded-control bg-card-soft [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-card-soft [&::-webkit-progress-value]:bg-primary"
    value={value} max={total} aria-label={label}/>;
}

function Metric({v,k,n,base}:{v:TezView;k:Focus;n:number;base?:number}){
  const title=v.l[k]!;
  const content=<>
    <span className="flex items-center justify-between gap-1 font-medium">{title}{!!n&&<ArrowUpRight className={arrow} aria-hidden/>}</span>
    <span className="grid gap-2">
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 tabular-nums">
        <strong className={cn(base===0?caption:'text-figure')}>{base===undefined?v.number(n):v.rate(n,base)}</strong>
        {!!base&&<span className={caption}>{n} / {base}</span>}
      </span>
      {base!==undefined&&<Meter value={n} total={base} label={title}/>}
    </span>
  </>;
  const style='grid min-w-0 content-between gap-3 rounded-control border border-border p-3';
  return n?<Link data-focus={k} prefetch={false} href={v.url('focus',k)} className={cn(style,'hover:bg-card-soft hover:underline')}>{content}</Link>:
    <div className={style} data-focus={k}>{content}</div>;
}

function Row({v,k,n,base}:{v:TezView;k:Focus;n:number;base?:number}){
  const content=<><span>{v.l[k]}</span><span className="inline-flex items-center gap-2 tabular-nums">
    <b>{n}</b>{!!base&&<span className={caption}>· {v.rate(n,base)}</span>}{!!n&&<ArrowUpRight aria-hidden className={arrow}/>}
  </span></>;
  return n?<Link data-focus={k} href={v.url('focus',k)} prefetch={false} className={cn(line,'hover:underline')}>{content}</Link>:
    <div data-focus={k} className={line}>{content}</div>;
}

export function Workload({v}:{v:TezView}){
  const {l,s,r,number,rate}=v;
  const m=s.comparison;
  return <>
    <section className={card}>
      <h2 className={heading}><ChartNoAxesColumn className={icon} aria-hidden/>{l.journey}</h2>
      <p className={caption}>{l.basis}</p>
      <Link data-focus="handled" href={v.url('focus','handled')} prefetch={false}
        className="flex min-h-control flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-control bg-selected px-3 py-2 text-selected-foreground hover:underline">
        <span className="inline-flex flex-wrap items-baseline gap-2 font-medium">{l.handled}
          <strong className="text-figure tabular-nums">{s.handled}</strong> · {rate(s.handled,r.support.count)}</span>
        <span className="inline-flex items-center gap-2">{l.total} · {r.support.count}<ArrowRight className="size-4" aria-hidden/></span>
      </Link>
      <div className="grid gap-2 tablet:grid-cols-3">
        {(['solved','passed','active'] as const).map(k=><Metric key={k} v={v} k={k} n={s[k]} base={s.handled}/>)}
      </div>
    </section>
    <section className={card}>
      <h2 className={heading}><Users className={icon} aria-hidden/>{l.traffic}</h2>
      <div>
        <Row v={v} k="silent" n={s.silent} base={s.handled}/>
        <Row v={v} k="worked" n={s.worked} base={s.handled}/>
        <div className={line}>
          <span className="min-w-0 flex-1 basis-56">{l.share}</span>
          <span className="inline-flex items-baseline gap-2 tabular-nums">
            <b>{rate(s.human,r.support.replies)}</b>
            {!!r.support.replies&&<span className={caption}>{s.human} / {r.support.replies}</span>}
          </span>
        </div>
      </div>
      <div data-tez-compare className="grid gap-3 rounded-control bg-card-soft p-3">
        <h3 className="font-semibold">{l.comparison}</h3>
        {m.expected===null?<p className={caption}>{l.unmatched}</p>:<>
          <dl className="grid grid-cols-2 gap-3 tabular-nums">
            {[[l.observed,number(m.observed)],[l.expected,number(m.expected)]].map(([label,value])=>
              <div key={label} className="grid content-between gap-1">
                <dt className={caption}>{label}</dt><dd className="text-figure font-semibold">{value}</dd>
              </div>)}
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-2">
            <span className="font-medium">{l.difference}</span>
            <strong data-tez-difference className="text-base tabular-nums">
              {m.observed-m.expected>=0.05?'+':''}{number(Math.abs(m.observed-m.expected)<0.05?0:m.observed-m.expected)}
            </strong>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <Link data-focus="matched" href={v.url('focus','matched')} className={link}>{l.matched} · {m.matched} / {m.settled}
              <ArrowUpRight className={arrow} aria-hidden/></Link>
            <span data-tez-controls>{l.controls} · {m.controls}</span>
          </div>
        </>}
        <p className={caption}>{l.caution}</p>
        <details><summary className="cursor-pointer font-medium text-link hover:underline">{l.method}</summary>
          <p className="pt-2">{l.rules}</p></details>
      </div>
    </section>
  </>;
}

export function Answers({v}:Props){
  const {l,s,t,rate,url}=v;
  const repeats=new URLSearchParams(v.period);
  repeats.set('repeats','on');
  repeats.set('solver','tez');
  if(v.a.module)repeats.set('topic',v.a.module);
  return <>
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className={heading}><ListChecks className={icon} aria-hidden/>{l.reviews}</h2>
        <Link className={link} href="/agent/ai-review?list=flagged">{l.review}<ArrowRight className={arrow} aria-hidden/></Link>
      </div>
      <p className={caption}>{l.basis}</p>
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 rounded-control bg-selected px-3 py-2 text-selected-foreground">
        <span>{l.allAnswers} · <b>{s.answers}</b></span><span>{l.linked} · <b>{s.linked}</b></span>
      </div>
      <div className="grid gap-2 tablet:grid-cols-3">
        <Metric v={v} k="flagged" n={s.flagged} base={s.linked}/>
        <Metric v={v} k="reviewed" n={s.reviewed} base={s.linked}/>
        <Metric v={v} k="unreviewed" n={s.unreviewed}/>
      </div>
      <p className={caption}>{l.flagHint}</p>
      <Row v={v} k="unlinked" n={s.answers-s.linked} base={s.answers}/>
      {!!(s.flags.length||s.reviews.length)&&<div className="grid min-w-0 gap-4 tablet:grid-cols-2">
        {!!s.flags.length&&<div>
          <h3 className="mb-2 font-semibold">{l.issues}</h3>
          {s.flags.map(x=><Link key={x.key} href={url('flag',x.key)} data-flag={x.key} className={cn(line,'hover:underline')}>
            <span>{v.flag(x.key)}</span><span className="inline-flex items-center gap-1 font-semibold">{x.count}<ArrowUpRight className={arrow} aria-hidden/></span>
          </Link>)}
        </div>}
        {!!s.reviews.length&&<div>
          <h3 className="mb-2 font-semibold">{t('aiReview.columns.result')}</h3>
          {s.reviews.map(x=><div key={x.key} className={line}><span>{v.review(x.key)}</span><b>{x.count}</b></div>)}
        </div>}
      </div>}
    </section>
    <section className={card}>
      <h2 className={heading}><MessageCircle className={icon} aria-hidden/>{l.feedback}</h2>
      <p className={caption}>{l.signals}</p>
      <div className="grid gap-x-5 tablet:grid-cols-2">
        <div>
          <Row v={v} k="answered" n={s.answered} base={s.handled}/>
          <Row v={v} k="clarified" n={s.clarified} base={s.handled}/>
          <Row v={v} k="unanswered" n={s.unanswered} base={s.handled}/>
        </div>
        <div>
          <Row v={v} k="helped" n={s.helped}/>
          <Row v={v} k="notHelped" n={s.notHelped}/>
          <Row v={v} k="requested" n={s.requested}/>
        </div>
      </div>
      <div>
        <Row v={v} k="reopened" n={s.reopened} base={s.helped}/>
        <div className={line}><span>{l.csat}</span><b>{rate(s.positive,s.rated)}</b></div>
        <div className={line}><span>{l.ratings}</span><b>{s.rated} / {s.solved}</b></div>
        <Row v={v} k="low" n={s.low}/>
      </div>
      <div className="rounded-control bg-card-soft px-3 pb-3">
        <Link className={link} href={'/agent/metrics?'+repeats+'#repeats'}>{l.repeatLink}<ArrowRight className={arrow} aria-hidden/></Link>
        <p className={caption}>{l.repeatNote}</p>
      </div>
    </section>
  </>;
}

export function Handoffs({v}:Props){
  const {s,l,rate,time}=v;
  return <>
    <section className={card}>
      <h2 className={heading}><Clock3 className={icon} aria-hidden/>{l.handoffs} · {s.passed} / {s.handled}</h2>
      <p className={caption}>{l.basis}</p>
      <div className="grid gap-2 tablet:grid-cols-3">
        <Metric v={v} k="waiting" n={s.waiting}/>
        {[[l.wait,s.wait],[l.longest,s.longest]].map(([title,value])=>
          <div key={title} className="grid content-between gap-2 rounded-control border border-border p-3">
            <span className="font-medium">{title}</span>
            <strong className={cn('tabular-nums',value===null?caption:'text-figure')}>{time(value as number|null)}</strong>
          </div>)}
      </div>
      <div>
        <Row v={v} k="responded" n={s.responded}/>
        <div className={line}><span>{l.after}</span><b>{s.after}</b></div>
        {!!s.unknownTime&&<Row v={v} k="unknownTime" n={s.unknownTime}/>}
      </div>
      <p className={caption}>{l.waitNote}</p>
    </section>
    <section className={card}>
      <h2 className={heading}><Route className={icon} aria-hidden/>{l.reasons}</h2>
      {!s.reasons.length&&<p className={caption}>{l.noCases}</p>}
      {s.reasons.map(g=><Link key={g.key} data-reason={g.key} prefetch={false} href={v.url('reason',g.key)}
        className="grid min-w-0 gap-2 border-t border-border pt-3 hover:underline">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-2 font-semibold text-link"><span className="first-letter:uppercase">{v.reason(g.key)}</span><ArrowUpRight className={arrow} aria-hidden/></span>
          <span className="tabular-nums"><strong>{g.count}</strong> · {rate(g.count,s.passed)}</span>
        </div>
        <Meter value={g.count} total={s.passed} label={v.reason(g.key)!}/>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-secondary-foreground">
          <span className="rounded-control bg-card-soft px-2 py-1 font-medium text-foreground">{l[g.category]}</span>
          <span>{l.priorAnswer} · {g.answered}</span>
          {g.wait!==null&&<span>{l.wait} · {time(g.wait)}</span>}
          {!!g.waiting&&<strong className="text-foreground">{l.waiting} · {g.waiting}</strong>}
        </div>
      </Link>)}
    </section>
  </>;
}
