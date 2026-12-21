import { ArrowLeft, ArrowRight, ListFilter, MessagesSquare } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { gapRights } from '@/modules/hdk/api/gaps';
import { isHdtError } from '@/modules/hdt/api';
import { tezReport } from '@/modules/hdt/api/tez-impact';
import { Alert } from '@/ui/components/alert';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TicketRef } from '@/ui/components/TicketRef';
import { cn } from '@/ui/cn';
import { metricsText, type MetricsQuery } from './load';
import { Answers, Handoffs, Workload } from './TezPanels';

const route='/agent/metrics/ai';
const tabs=['summary','tez','answers','handoffs'] as const;
type Tab=typeof tabs[number];
type Report=NonNullable<Awaited<ReturnType<typeof tezReport>>>;
type Labels=Record<string,string>;
const link='inline-flex min-h-control items-center gap-1 text-sm font-medium text-link hover:underline';
const muted='text-sm text-secondary-foreground';
const reset=(period:string,tab:Tab)=>route+'?'+period+'&tab='+tab;

export async function TezNav({tab,period}:{tab:Tab;period:string}){
  const {t}=await metricsText();
  const l=t.raw('metrics.p1.tezImpact') as Labels;
  return <nav aria-label={l.nav} className="flex flex-wrap gap-1 border-b border-border pb-2">
    {tabs.map(key=>{
      const params=new URLSearchParams(period);
      if(key!=='summary'){
        params.set('tab',key);
        params.delete('line');
      }else for(const k of ['module','language','channel'])params.delete(k);
      return <Link key={key} data-tez-tab={key} prefetch={false} aria-current={key===tab?'page':undefined}
        className={cn(link,'rounded-control px-3',key===tab&&'bg-selected font-semibold text-selected-foreground')}
        href={route+'?'+params}>{l[key]}</Link>;
    })}
  </nav>;
}

function makeView(r:Report,tab:Tab,period:string,text:Awaited<ReturnType<typeof metricsText>>){
  const {t,share,none,number}=text;
  const l=t.raw('metrics.p1.tezImpact') as Labels;
  const common=new URLSearchParams(period);
  const a=r.args;
  for(const k of ['module','language','channel'] as const)if(a[k])common.set(k,a[k]);
  const url=(key?:'reason'|'focus'|'flag',value?:string,page=1)=>{
    const params=new URLSearchParams(common);
    params.set('tab',tab);
    if(key&&value)params.set(key,value);
    if(page>1)params.set('page',String(page));
    return route+'?'+params+(key?'#tez-list':'#tez-report');
  };
  const names=new Map(r.modules.map(x=>[x.moduleId,x.name]));
  const name=(id:string|null)=>id?names.get(id)??t('metrics.breakdown.unknown'):t('metrics.breakdown.noModule');
  const source=(k:string)=>t.has('metrics.sources.names.'+k)?t('metrics.sources.names.'+k):t('metrics.breakdown.unknown');
  const reason=(k:string)=>t.has('ticket.aiReasons.'+k)?t('ticket.aiReasons.'+k):l.other;
  const flag=(k:string)=>t.has('ticket.flag.reasons.'+k)?t('ticket.flag.reasons.'+k):l.other;
  const review=(k:string)=>t.has('aiReview.results.'+k)?t('aiReview.results.'+k):l.other;
  const time=(n:number|null)=>n===null?none:(n>0&&n<1?'< 1':number(n,0))+' '+l.minutes;
  const rate=(n:number,of:number)=>share(of?100*n/of:null);
  return {r,a,s:r.stats,l,t,url,name,source,reason,flag,review,rate,time,number,none,period,common:common.toString()};
}
export type TezView=ReturnType<typeof makeView>;

export async function TezDashboard({tab,staff,query,period}:{
  tab:Exclude<Tab,'summary'>;staff:StaffContext;query:MetricsQuery;period:string;
}){
  const text=await metricsText();
  const {t,locale}=text;
  const labels=t.raw('metrics.p1.knowledgeImpact') as Labels;
  const arg=(key:string)=>firstParam(query[key])||undefined;
  const params=new URLSearchParams(period);
  const r=await tezReport(staff,{
    ...Object.fromEntries(params),locale,language:arg('language'),channel:arg('channel'),module:arg('module'),
    focus:arg('focus'),flag:arg('flag'),reason:arg('reason'),page:arg('page'),
  }).catch(error=>{
    if(isHdtError(error)&&error.code==='invalid_input')return 'invalid' as const;
    throw error;
  });
  if(!r||r==='invalid')return <>
    <TezNav tab={tab} period={period}/>
    <Alert live={false}>{r==='invalid'?t('metrics.errors.invalid_input'):labels.capped}{' '}
      <Link className={link} href={reset(r?period:'period=7',tab)}>{labels.reset}</Link>
    </Alert>
  </>;
  const v=makeView(r,tab,period,text);
  const {l,a}=v;
  const gaps=a.reason==='no_solution'||a.reason==='low_confidence'?(await gapRights(staff)).read:false;
  return <>
    <TezNav tab={tab} period={v.common}/>
    <div data-tez-report id="tez-report" className="grid min-w-0 scroll-mt-20 gap-4 text-sm wrap-anywhere">
      <form method="get" className="flex min-w-0 flex-wrap items-end gap-3">
        {[...params].map(([k,value])=><input type="hidden" key={k} name={k} value={value}/>)}
        <input type="hidden" name="tab" value={tab}/>
        <label className="grid min-w-0 flex-auto gap-1 font-medium">{labels.module}
          <Select name="module" defaultValue={a.module??''}>
            <option value="">{labels.all}</option><option value="none">{v.name(null)}</option>
            {r.modules.map(m=><option key={m.moduleId} value={m.moduleId}>{m.name}</option>)}
          </Select>
        </label>
        <label className="grid min-w-0 flex-auto gap-1 font-medium">{l.channel}
          <Select name="channel" defaultValue={a.channel??''}>
            <option value="">{labels.all}</option>
            {r.sources.map(k=><option key={k} value={k}>{v.source(k)}</option>)}
          </Select>
        </label>
        <label className="grid flex-auto gap-1 font-medium">{labels.language}
          <Select name="language" defaultValue={a.language??''}>
            <option value="">{labels.all}</option>
            {['ru','uz','en'].map(k=><option key={k} value={k}>{k.toUpperCase()}</option>)}
          </Select>
        </label>
        <SubmitButton data-apply><ListFilter className="size-4" aria-hidden/>{labels.apply}</SubmitButton>
        {(a.module||a.language||a.channel)&&<Link className={link} href={reset(period,tab)}>{labels.reset}</Link>}
      </form>
      {r.list?<Cases v={v} list={r.list} gaps={gaps}/>:!v.s.handled?
        <Alert live={false}><span data-tez-empty>{l.empty} {l.total} · {r.support.count}</span></Alert>:
        tab==='tez'?<Workload v={v}/>:tab==='answers'?<Answers v={v}/>:<Handoffs v={v}/>}
    </div>
  </>;
}

function Cases({v,list,gaps}:{v:TezView;gaps:boolean;list:NonNullable<Report['list']>}){
  const {l,a,t,url,reason,flag,review}=v;
  const key=a.reason?'reason':a.flag?'flag':'focus';
  const title=a.reason?reason(a.reason):a.flag?flag(a.flag):l[a.focus!];
  const group=v.s.reasons.find(g=>g.key===a.reason);
  const page=(n:number)=>url(key,a[key],n);
  return <section id="tez-list" data-tez-list className="grid min-w-0 scroll-mt-20 gap-3 rounded-card border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <Link data-tez-close href={url()} className={link}><ArrowLeft className="size-4" aria-hidden/>{l.close}</Link>
      {(a.flag||a.focus==='unreviewed'||a.focus==='flagged')&&<Link className={link} href="/agent/ai-review?list=flagged">
        {l.review}<ArrowRight className="size-4" aria-hidden/></Link>}
    </div>
    <h2 className="flex items-center gap-2 text-base font-semibold"><MessagesSquare className="size-5 shrink-0 text-link" aria-hidden/>{title}</h2>
    {group&&<div className="rounded-control bg-selected p-3 text-selected-foreground">
      <b>{l.action}</b><p>{l[group.category+'Guidance']}</p>
      {gaps&&group.category==='knowledge'&&<Link className={link} href={'/agent/metrics/knowledge?'+v.period+'&tab=gaps'+
        (a.module?'&module='+a.module:'')+(a.language?'&language='+a.language:'')}>{t('kb.gaps.title')}<ArrowRight className="size-4" aria-hidden/></Link>}
    </div>}
    <p className={muted}>{l.tickets} · {list.total}</p>
    {!list.total&&<p>{l.noCases}</p>}
    {list.items.map(item=><article key={item.number} data-tez-case className="grid gap-2 border-t border-border py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <TicketRef number={Number(item.number)}/>
        <span className={muted}>{v.name(item.module)} · {v.source(item.source)} · {item.language.toUpperCase()}</span>
        <strong className="first-letter:uppercase">{item.state==='resolved_by_ai'?l.solved:item.state==='active'?l.active:reason(item.reason??'other')}</strong>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        {item.waiting!==null&&<strong>{l.waiting} · {v.time(item.waiting)}</strong>}
        {item.wait!==null&&<span>{l.responded} · {v.time(item.wait)}</span>}
        <span>{l.human} · {item.human}</span>
        {item.score!==null&&<span>{t('aiReview.columns.rating')} · {item.score} / 5</span>}
        {item.reopened&&<span>{l.reopened}</span>}
        {item.clarified&&<span>{l.clarified}</span>}
      </div>
      {(item.helped||item.notHelped||item.requested)&&<div className="flex flex-wrap gap-x-2">
        <span className={muted}>{l.reaction}</span>
        {(['helped','notHelped','requested'] as const).map(k=>item[k]&&<b key={k}>{l[k]}</b>)}
      </div>}
      {a.focus==='matched'&&<div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        <span>{l.average} · <b>{v.number(item.average)}</b></span>
        <span className={muted}>{l.controls} · {item.peers}</span>
      </div>}
      {item.answers.map((answer,i)=><div key={i} className="flex flex-wrap gap-x-3 gap-y-1 rounded-control bg-card-soft px-3 py-2">
        <span className={muted}>{l.reply} · {i+1}</span>
        <span>{!answer.linked?l.unlinked:answer.flagged?flag(answer.reason??'other'):l.unmarked}</span>
        {answer.result?<b>{review(answer.result)}</b>:answer.flagged&&<b>{t('aiReview.noResult')}</b>}
      </div>)}
    </article>)}
    {list.pages>1&&<nav className="flex flex-wrap items-center justify-center gap-4">
      {list.page>1&&<Link className={link} href={page(list.page-1)}>{t('metrics.review.back')}</Link>}
      <span>{list.page} / {list.pages}</span>
      {list.page<list.pages&&<Link data-tez-next className={link} href={page(list.page+1)}>{t('metrics.review.next')}</Link>}
    </nav>}
  </section>;
}
