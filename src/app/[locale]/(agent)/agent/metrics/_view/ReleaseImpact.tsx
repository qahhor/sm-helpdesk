import { ArrowRight, ArrowUpRight, CalendarDays, ChartNoAxesColumn, TriangleAlert } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import type { StaffContext } from '@/modules/hdc/api';
import type { releaseEvidence } from '@/modules/hdk/api/release-evidence';
import { listModuleOptions } from '@/modules/hdr/api';
import { Alert } from '@/ui/components/alert';
import { TicketRef } from '@/ui/components/TicketRef';
import { cn } from '@/ui/cn';
import { metricsText } from './load';
import './release-impact.css';

type Report=Awaited<ReturnType<typeof releaseEvidence>>;
type Props={staff:StaffContext;r:Report;url:(v:Record<string,string>)=>string;l:Record<string,string>};
type Window=NonNullable<Report['impact']>[number];
const card='grid min-w-0 scroll-mt-20 gap-4 rounded-card border border-border bg-card p-4 text-sm wrap-anywhere';
const caption='text-sm text-secondary-foreground';
const link='inline-flex min-h-control max-w-full items-center gap-1 rounded-control font-medium text-link hover:underline';
// Обычный progress не создаёт скрытого фрагмента SVG с запрещённым стилем при потоковой выдаче React.

function Daily({row,peak,label}:{row:Window;peak:number;label:string}){
  return <ol aria-label={label} className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
    {row.days.map(({day,value})=>{
      return <li key={day} data-activity-day className="grid min-w-0 gap-1">
        <span className="sr-only">{day}</span>
        <span className="font-medium">{value??'·'}</span>
        <progress aria-hidden value={value??0} max={peak}
          className={cn('h-16 w-full appearance-none overflow-hidden rounded-control bg-card-soft [&::-webkit-progress-bar]:bg-card-soft',
            row.before?'[&::-moz-progress-bar]:bg-secondary-foreground [&::-webkit-progress-value]:bg-secondary-foreground':
              '[&::-moz-progress-bar]:bg-primary [&::-webkit-progress-value]:bg-primary')}/>
        <time aria-hidden title={day} dateTime={day} className="whitespace-nowrap text-secondary-foreground">{day.slice(8)}</time>
      </li>;
    })}
  </ol>;
}

export async function ReleaseImpact({staff,r,url,l}:Props){
  const {t,locale,share,format,none}=await metricsText();
  const p=(k:string)=>t('metrics.p1.'+k);
  const box=<h3 className="flex items-center gap-2 text-base font-semibold"><ChartNoAxesColumn className="size-5 shrink-0 text-link" aria-hidden/>{l.impact}</h3>;
  const a=r.analysis;
  if(!r.impact||!a)return <section className={card} id="release-impact">{box}<Alert live={false}>{l.noModules}</Alert></section>;
  const [before,after]=[r.impact[0]!,r.impact[1]!];
  const list=a.list;
  const names=new Map((await listModuleOptions(staff.actor,locale,r.modules)).map(m=>[m.moduleId,m.name]));
  const modules=r.modules.map(id=>({id,name:names.get(id)??t('metrics.breakdown.noModule'),
    before:before.counts[id]??0,after:after.counts[id]??0})).sort((x,y)=>y.after-x.after||y.before-x.before||x.name.localeCompare(y.name));
  const number=(value:number)=>format.number(value,{maximumFractionDigits:1,signDisplay:'exceptZero'});
  const peak=Math.max(1,...r.impact.flatMap(w=>w.days.map(d=>d.value??0)));
  const tickets=(window:string,module='',page=1)=>url({window,module,tickets:String(page)})+'#impact-list';
  const details=(w:Window,n:number)=>w.elapsed?n+' / '+w.affected:none;
  const metrics=[
    [p('known'),'versions'],[l.exact,'matched'],[l.issue,'problems'],[l.signatures,'signed'],[l.unique,'signatures'],
  ] as const;
  const counts='grid min-w-0 grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-2 border-b border-border py-1.5 tabular-nums';
  return <section id="release-impact" data-release-impact className={card}>
    {box}
    <div className="grid gap-1">
      <p className={caption}>{l.scope}</p>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary-foreground">
        <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-4" aria-hidden/>{r.day} · {a.zone}</span>
        <span>{l.asOf} {after.today}</span>
      </p>
    </div>
    {a.delta?<div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-1 rounded-control bg-selected p-3 text-selected-foreground">
      <h4 className="col-span-2 font-semibold">{l.delta}</h4>
      <div className="grid content-between gap-1">
        <span>{l.volume}</span>
        <strong className="text-figure tabular-nums" data-count-change>{number(a.delta.count)}</strong>
      </div>
      <div className="grid content-between gap-1">
        <span>{l.share}</span>
        <strong className="text-figure tabular-nums">{a.delta.points===null?none:<>{number(a.delta.points)} <span className="text-sm">{l.points}</span></>}</strong>
      </div>
    </div>:<Alert live={false}><span data-incomplete>{l.partial}</span></Alert>}
    <div className="grid min-w-0 gap-3 tablet:grid-cols-2">
      {r.impact.map(w=>{
        const side=w.before?'before':'after';
        return <div key={side} className="grid min-w-0 gap-3 rounded-control border border-border p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <h4 className="font-semibold">{p(side)}</h4>
            <span className="text-xs text-secondary-foreground">{w.days[0]!.day} / {w.days[6]!.day}</span>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            {w.affected?<Link className={cn(link,'text-figure')} href={tickets(side)} aria-label={l.list+' · '+p(side)+' · '+w.affected}>
              {w.affected}<ArrowUpRight className="size-4" aria-hidden/></Link>:<strong className="text-figure">{w.elapsed?0:none}</strong>}
            <span className={caption}>{w.elapsed?w.affected+' / '+w.total+' · '+share(w.total?100*w.affected/w.total:null):none}</span>
          </div>
          <Daily row={w} peak={peak} label={l.activity+' · '+p(side)}/>
          {!w.complete&&<p className={caption}>{l.elapsed} · {w.elapsed} / 7</p>}
        </div>;
      })}
    </div>
    <p className={caption}>{l.caution}</p>
    <div id="release-modules" className="min-w-0 scroll-mt-20">
      <div className={cn(counts,'font-semibold')}><h4>{l.modules}</h4><span className="text-end">{l.before}</span><span className="text-end">{l.after}</span></div>
      {modules.map(m=><div key={m.id} className={counts}>
        <span className="min-w-0">{m.name}</span>
        {r.impact!.map(w=>{
          const side=w.before?'before':'after';
          const value=m[side];
          return <div className="text-end" key={side}>{value?<Link prefetch={false} className={cn(link,'px-1')}
            data-module-after={w.before?undefined:''} href={tickets(side,m.id)} aria-label={m.name+' · '+p(side)+' · '+value}>
            {value}<ArrowUpRight className="size-4 shrink-0" aria-hidden/></Link>:w.elapsed?0:none}</div>;
        })}
      </div>)}
    </div>
    {list&&<div id="impact-list" className="grid min-w-0 scroll-mt-20 gap-2 rounded-control bg-card-soft p-3" data-impact-list>
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h4 className="font-semibold">{list.module?names.get(list.module):l.list} · {p(list.window)} · {list.total}</h4>
        <Link href={url({})+'#release-modules'} className={link}>{l.close}</Link>
      </div>
      {list.tickets.map(ticket=><div key={ticket.number} data-impact-ticket className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-2">
        <TicketRef number={Number(ticket.number)}/>
        <span className={caption}>{ticket.day} · {names.get(ticket.module)}</span>
        <span>{l[ticket.matched?'exact':ticket.known?'otherVersion':'unknownVersion']}{ticket.problem&&' · '+l.issue}</span>
      </div>)}
      {list.total>12&&<div className="flex flex-wrap items-center justify-center gap-4">
        {list.page>1&&<Link className={link} href={tickets(list.window,list.module,list.page-1)}>{t('metrics.review.back')}</Link>}
        <span>{list.page} / {Math.ceil(list.total/12)}</span>
        {list.page*12<list.total&&<Link className={link} href={tickets(list.window,list.module,list.page+1)}>{t('metrics.review.next')}</Link>}
      </div>}
    </div>}
    <div>
      <div className={cn(counts,'font-semibold')}><h4>{l.signal}</h4><span className="text-end">{l.before}</span><span className="text-end">{l.after}</span></div>
      {metrics.map(([title,key])=><div key={key} className={counts}>
        <span className={caption}>{title}</span>
        {r.impact!.map(w=><span key={String(w.before)} className="text-end">{key==='signatures'?(w.elapsed?w.signatures:none):details(w,w[key])}</span>)}
      </div>)}
      {!!a.delta&&<p className="mt-2">{l.new} · <strong>{after.novel}</strong></p>}
    </div>
    <div className="rounded-control border border-border bg-card-soft px-3 py-2">
      <h4 className="mb-1 flex items-center gap-2 font-semibold">
        {(!!a.overlap.length||!!a.outages.length)&&<TriangleAlert className="size-4" aria-hidden/>}{l.context}
      </h4>
      {!a.overlap.length&&!a.outages.length&&<p className={caption}>{l.noEvents}</p>}
      {a.overlap.map(o=><div key={o.id}><Link className={link} href={url({release:o.id})}>
        {l.overlap} · {o.version} · {o.day}<ArrowRight className="size-4 shrink-0" aria-hidden/></Link></div>)}
      {a.outages.map(o=><div key={o.number}><Link className={link} href={'/agent/problems/'+o.number+'?tab=outage'}>
        {l.outage} №{o.number} · {[o.before&&l.before,o.after&&l.after].filter(Boolean).join(', ')}<ArrowRight className="size-4 shrink-0" aria-hidden/></Link></div>)}
    </div>
  </section>;
}
