import { ArrowRight, BookOpenCheck, ListFilter, Search, Repeat2 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { listGaps } from '@/modules/hdk/api/gaps';
import { isHdtError } from '@/modules/hdt/api';
import { knowledgeImpact } from '@/modules/hdt/api/knowledge-impact';
import { listModuleOptions } from '@/modules/hdr/api';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { metricsText, type MetricsQuery } from './load';
import { MatchedComparison } from './MatchedComparison';
import { KnowledgeCases } from './KnowledgeCases';

export type Report=NonNullable<Awaited<ReturnType<typeof knowledgeImpact>>>;
export type Labels=Record<string,string>;
export type Url=(params:Record<string,string|number>,hash?:string)=>string;
const route='/agent/metrics/knowledge';
const card='grid min-w-0 scroll-mt-20 gap-3 rounded-card border border-border bg-card p-4 text-sm wrap-anywhere';
const muted='text-sm text-secondary-foreground';
const link='inline-flex min-h-control items-center gap-1 text-sm font-medium text-link hover:underline';
const chip=(active:boolean)=>cn('inline-flex min-h-control items-center rounded-control px-3 text-sm font-medium hover:underline',
  active?'bg-selected font-semibold text-selected-foreground':'text-link');
const heading='flex items-center gap-2 text-base font-semibold';
const pages=(p:{page:number;pages:number},key:string,url:Url,l:Labels,hash:string)=>p.pages>1&&
  <nav className="flex flex-wrap items-center justify-center gap-4">
    {p.page>1&&<Link className={link} href={url({[key]:p.page-1},hash)}>{l.back}</Link>}
    <span>{p.page} / {p.pages}</span>
    {p.page<p.pages&&<Link className={link} href={url({[key]:p.page+1},hash)}>{l.next}</Link>}
  </nav>;

type Tab='overview'|'impact'|'gaps';
export async function KnowledgeTabs({tab,impact,period}:{tab:Tab;impact:boolean;period:string}) {
  const {t}=await metricsText();
  const l=t.raw('metrics.p1.knowledgeImpact') as Labels;
  return <nav aria-label={l.nav} className="flex flex-wrap gap-1 border-b border-border pb-2">
    {['overview',...(impact?['impact']:[]),'gaps'].map(k=>{
      const params=new URLSearchParams(period);
      if(k!=='overview')params.set('tab',k);
      else for(const item of ['language','module','source'])params.delete(item);
      return <Link key={k} data-knowledge-tab={k} className={chip(k===tab)} aria-current={k===tab?'page':undefined}
        prefetch={false} href={route+'?'+params}>{l[k]}</Link>;
    })}
  </nav>;
}

export async function KnowledgeDashboard({staff,tab,query,period,impact}:{
  staff:StaffContext;tab:'impact'|'gaps';query:MetricsQuery;period:string;impact:boolean;
}){
  const {t,locale}=await metricsText();
  const l=t.raw('metrics.p1.knowledgeImpact') as Labels;
  const base=new URLSearchParams(period);
  const arg=(k:string)=>firstParam(query[k])||undefined;
  const isArticle=tab==='impact';
  const result=impact?await knowledgeImpact(staff,{
    ...Object.fromEntries(base),locale,module:arg('module'),language:arg('language'),source:arg('source'),
    ...isArticle?{channel:arg('channel'),article:arg('article'),page:arg('page')}:{gap:arg('gap'),gaps:arg('gaps')},
    cases:arg('cases'),outcome:arg('outcome'),
  }).catch(error=>{
    if(isHdtError(error)&&error.code==='invalid_input')return 'invalid' as const;
    throw error;
  }):null;
  if(result==='invalid')return <Alert tone="danger">{t('metrics.errors.invalid_input')} <Link className={link}
    href={route+'?'+base+'&tab='+tab}>{l.reset}</Link></Alert>;
  const r=result;
  const a=r?.args;
  const moduleName=(id:string|null)=>!id||id==='none'?t('metrics.breakdown.noModule'):r?.names.get(id)??t('metrics.breakdown.unknown');
  const common=new URLSearchParams(base);
  if(a?.module)common.set('module',a.module);
  if(a?.language)common.set('language',a.language);
  if(a?.source&&a.source!=='any')common.set('source',a.source);
  const url:Url=(values,hash='kb-report')=>{
    const params=new URLSearchParams(common);
    params.set('tab',tab);
    if(a&&isArticle&&a.channel!=='all')params.set('channel',a.channel);
    if(a&&isArticle&&a.page>1)params.set('page',String(a.page));
    if(a&&!isArticle&&a.gaps>1)params.set('gaps',String(a.gaps));
    for(const [k,v] of Object.entries(values)){
      if(v)params.set(k,String(v));
      else params.delete(k);
    }
    return route+'?'+params+'#'+hash;
  };
  const selected=!!(a?.gap||a?.article);
  const moduleIds=[...new Set([...(r?.modules??[]),...(a?.module?[a.module]:[])])];
  const review=new URLSearchParams(base);
  review.set('repeats','on');
  review.set('repeatState','pending');
  if(a?.module)review.set('topic',a.module);
  if(a?.source)review.set('solver',a.source);
  return <>
    <KnowledgeTabs impact={impact} tab={tab} period={common.toString()}/>
    <div id="kb-report" data-knowledge-impact className="grid min-w-0 scroll-mt-20 gap-4 text-sm wrap-anywhere">
      {impact&&!r&&<Alert live={false}>{l.capped}</Alert>}
      {r&&a&&<>
        <form method="get" className="flex min-w-0 flex-wrap items-end gap-3">
          {[...base].map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
          <input type="hidden" name="tab" value={tab}/>
          <label className="grid min-w-0 flex-auto gap-1 font-medium">{l.module}
            <Select name="module" className="w-full min-w-0 max-w-full" defaultValue={a.module??''}>
              <option value="">{l.all}</option>
              {moduleIds.map(id=><option value={id} key={id}>{moduleName(id)}</option>)}
            </Select>
          </label>
          <label className="grid flex-auto gap-1 font-medium">{l.language}
            <Select name="language" defaultValue={a.language??''}>
              <option value="">{l.all}</option>{['ru','uz','en'].map(k=><option value={k} key={k}>{k.toUpperCase()}</option>)}
            </Select>
          </label>
          <label className="grid flex-auto gap-1 font-medium">{l.solver}
            <Select name="source" defaultValue={a.source}>
              <option value="any">{l.all}</option><option value="human">{l.human}</option><option value="tez">{l.tez}</option>
            </Select>
          </label>
          <SubmitButton data-apply><ListFilter className="size-4" aria-hidden/>{l.apply}</SubmitButton>
          {(a.language||a.module||a.source!=='any')&&<Link className={link} href={route+'?'+base+'&tab='+tab}>{l.reset}</Link>}
        </form>
        {!r.all.available?<Alert live={false}>{l.expired}</Alert>:!r.all.mature&&!r.all.fresh?
          <Alert live={false}>{l.empty}</Alert>:<>
          {selected?(r.detail?<KnowledgeCases r={r} detail={r.detail} l={l} url={url} moduleName={moduleName}/>:
            <Alert live={false}>{l.missing} <Link href={url({})} className={link}>{l.close}</Link></Alert>):isArticle?
            <ArticleComparison r={r} l={l} url={url}/>:<section className={card}>
              <h2 className={heading}><Search className="size-5 shrink-0 text-link" aria-hidden/>{l.inspect}</h2>
              <p className={muted}>{l.gapText}</p>
              {!r.gaps.total&&<p>{l.noGap}</p>}
              {r.gaps.items.map(g=><Link key={g.key} data-open-gap href={url({gap:g.key},'kb-detail')}
                className="flex min-h-control flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3 hover:underline">
                <span className="inline-flex items-center gap-2 font-semibold text-link">
                  {moduleName(g.module)} · {g.language.toUpperCase()}<ArrowRight className="size-4 shrink-0" aria-hidden/>
                </span>
                <span className="tabular-nums">{l.repeated} · <b>{g.stats.repeated} / {g.stats.eligible}</b></span>
              </Link>)}
              {!!r.translationGaps.length&&<>
                <h3 className="mt-2 font-semibold">{l.languages}</h3>
                {r.translationGaps.map(g=><Link key={g.number+g.language} prefetch={false}
                  href={url({tab:'impact',article:g.number,language:g.language},'kb-detail')}
                  className="grid min-h-control gap-1 border-t border-border pt-2 hover:underline">
                  <strong className="text-link" lang={g.locale}>{g.title}</strong>
                  <span>{g.language.toUpperCase()} · {l[g.state]} · {l.repeated} · {g.stats.repeated} / {g.stats.eligible}</span>
                </Link>)}
              </>}
              {pages(r.gaps,'gaps',url,l,'kb-report')}
            </section>}
          {!!r.all.awaiting&&<Alert live={false}>{l.minimum} <Link className={link} href={'/agent/metrics?'+review+'#repeats'}>
            {l.review} · {r.all.awaiting}<ArrowRight className="size-4" aria-hidden/></Link></Alert>}
        </>}
      </>}
      {!isArticle&&<Topics staff={staff} l={l} language={a?.language} module={a?.module}/>}
    </div>
  </>;
}

async function Topics({staff,l,module,language}:{staff:StaffContext;l:Labels;module?:string;language?:'ru'|'uz'|'en'}){
  const {t,locale}=await metricsText();
  const topics=await listGaps(staff,{periodDays:90,moduleId:module==='none'?null:module,locale:language});
  const shown=topics.slice(0,8);
  const names=new Map((await listModuleOptions(staff.actor,locale,[...new Set(shown.flatMap(r=>r.moduleId?[r.moduleId]:[]))])).map(x=>[x.moduleId,x.name]));
  const gaps='/agent/kb/gaps?period=90';
  return <section className={card}>
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <h2 className={heading}><BookOpenCheck className="size-5 shrink-0 text-link" aria-hidden/>{l.topics}</h2>
      <Link className={link} href={gaps}>{l.queue}<ArrowRight className="size-4" aria-hidden/></Link>
    </div>
    <p className={muted}>{l.topicsNote}</p>
    {!shown.length&&<p>{l.emptyTopics}</p>}
    {shown.map(row=><Link key={row.gapId} data-topic-link className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3 hover:underline"
      href={gaps+'&source='+row.source+(row.moduleId?'&module='+row.moduleId:'')+'#gap-'+row.gapId}>
      <span className="grid gap-1"><strong lang={row.locale} className="text-link">{row.topic}</strong>
        <span className={muted}>{t('kb.gaps.sources.'+row.source)} · {row.locale.toUpperCase()}{row.moduleId&&' · '+(names.get(row.moduleId)??t('metrics.breakdown.unknown'))}</span>
      </span>
      <span className="inline-flex min-h-control items-center gap-2 font-medium">{l.frequency} · {row.count}
        <ArrowRight className="size-4 text-link" aria-hidden/></span>
    </Link>)}
    {topics.length>shown.length&&<p className={muted}>{l.top} · {shown.length}</p>}
  </section>;
}

async function ArticleComparison({r,l,url}:{r:Report;l:Labels;url:Url}){
  const {share}=await metricsText();
  const pct=(s:Report['all'])=>s.eligible?100*s.repeated/s.eligible:null;
  const breakdown=[
    ['eligible',r.all.eligible],['fresh',r.all.fresh],['unknown',r.all.unknown],['unverified',r.unverified],
  ] as const;
  return <>
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 className={heading}><Repeat2 className="size-5 shrink-0 text-link" aria-hidden/>{l.title}</h2>
        <a href="#kb-articles" className={link}>{l.articles} · {r.pagination.total}<ArrowRight className="size-4" aria-hidden/></a>
      </div>
      <p className={muted}>{l.basis}</p>
      <div className="grid min-w-0 gap-3 tablet:grid-cols-2">
        {(['linked','without'] as const).map(key=>{
          const stats=r[key],rate=pct(stats);
          return <div key={key} className="grid min-w-0 gap-2 rounded-control border border-border p-3 tabular-nums">
            <h3 className="font-semibold">{l[key]}</h3>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <strong className={cn(rate!==null?'text-figure':muted)}>{share(rate)}</strong>
              <span className={muted}>{stats.repeated} / {stats.eligible}</span>
            </div>
            {rate!==null&&<progress value={stats.repeated} max={stats.eligible} aria-label={l[key]+' · '+l.repeated}
              className={cn('h-2 w-full appearance-none overflow-hidden rounded-control bg-card-soft [&::-webkit-progress-bar]:bg-card-soft',
                key==='linked'?'[&::-moz-progress-bar]:bg-primary [&::-webkit-progress-value]:bg-primary':
                '[&::-moz-progress-bar]:bg-secondary-foreground [&::-webkit-progress-value]:bg-secondary-foreground')}/>}
            <span className={muted}>{l.extra} · {stats.tickets}</span>
          </div>;
        })}
      </div>
      <MatchedComparison c={r.compare} l={l}/>
      <dl className="grid grid-cols-2 gap-2 border-t border-border pt-3 tablet:grid-cols-4">
        {breakdown.map(([k,value])=><div key={k} className="grid content-between gap-1">
          <dt className={muted}>{l[k]}</dt><dd className="text-base font-semibold tabular-nums">{value}</dd>
        </div>)}
      </dl>
    </section>
    <section className={card} id="kb-articles">
      <h2 className={heading}><BookOpenCheck className="size-5 shrink-0 text-link" aria-hidden/>{l.articles} · {r.pagination.total}</h2>
      <p className={muted}>{l.ranking}</p>
      <nav className="flex flex-wrap gap-1" aria-label={l.channel}>
        {['all','staff','opened','tez'].map(k=><Link data-channel={k} prefetch={false} key={k} className={chip(r.args.channel===k)}
          aria-current={r.args.channel===k?'page':undefined} href={url({channel:k,page:1},'kb-articles')}>{l[k]}</Link>)}
      </nav>
      {!r.articles.length&&<p data-empty-articles>{l.emptyArticles}</p>}
      {r.articles.map(a=><Link key={a.number} data-open-article prefetch={false} href={url({article:a.number},'kb-detail')}
        className="grid min-w-0 items-center gap-2 border-t border-border pt-3 hover:underline tablet:grid-cols-[1fr_auto]">
        <span className="grid gap-1">
          <strong className="text-link" lang={a.locale}>№{a.number} · {a.title}</strong>
          <span className={cn(muted,'flex flex-wrap gap-x-3')}>
            <span>{l.extra} · {a.stats.tickets}</span>
            {!!a.stats.awaiting&&<span>{l.pending} · {a.stats.awaiting}</span>}
          </span>
          {!!a.absent&&<span>{l.noCopy} · {a.absent}</span>}
        </span>
        <span className="flex min-h-control items-center gap-2 tabular-nums">
          <span>{a.stats.repeated} / {a.stats.eligible}</span>
          <strong>{share(pct(a.stats))}</strong><ArrowRight className="size-4 shrink-0 text-link" aria-hidden/>
        </span>
      </Link>)}
      {pages(r.pagination,'page',url,l,'kb-articles')}
    </section>
  </>;
}
