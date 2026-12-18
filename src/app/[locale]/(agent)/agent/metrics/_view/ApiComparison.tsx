import { ArrowLeft, ArrowRight, ChevronRight, CircleHelp, FileCheck2, Files, GitCompareArrows, TriangleAlert } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { apiComparison, draftApiRisks } from '@/modules/hdk/api/api-comparison';
import { contentAccess, isHdkError } from '@/modules/hdk/api/content-review';
import { Alert } from '@/ui/components/alert';
import { cn } from '@/ui/cn';
import { submit } from '../review-actions';
import { periodCarry } from '../sections';
import { metricsText, type MetricsQuery } from './load';
import { ReviewForm } from './ReviewForm';
import { VersionPicker } from './VersionPicker';

type Props={staff:StaffContext;query:MetricsQuery};
type Report=Awaited<ReturnType<typeof apiComparison>>;
type Labels=Record<string,string>;
type Row=Report['rows'][number];
const panel='grid min-w-0 gap-3 rounded-card border border-border bg-card p-4';
const link='inline-flex min-h-control max-w-full items-center gap-1 text-sm font-medium wrap-anywhere text-link hover:underline';
const caption='text-sm text-secondary-foreground';
const focus='focus-visible:outline-2 focus-visible:outline-ring';
const path='/agent/metrics/api';
const filters=[
  ['breaking',TriangleAlert],['review',CircleHelp],['docs',FileCheck2],['articles',Files],
] as const;
const carry=(q:MetricsQuery,extra:Record<string,string>)=>new URLSearchParams({...Object.fromEntries(new URLSearchParams(periodCarry(q))),...extra}).toString();

export async function DraftApiRisks({staff,id,revision,query}:Props&{id:string;revision:number}){
  if(!(await contentAccess(staff)).api)return null;
  const {t}=await metricsText();
  const l=t.raw('metrics.p1.versionsDiff') as Labels;
  const risks=await draftApiRisks(staff,id,revision);
  const url=path+'?'+carry(query,{tab:'compare',release:id});
  return <section data-draft-risks className="grid min-w-0 gap-2 rounded-card border border-border bg-card-soft p-3">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <h3 className="flex items-center gap-2 font-semibold"><GitCompareArrows aria-hidden className="size-5 shrink-0"/>{l.preflight}</h3>
      <Link href={url} className={link}>{l.pick}<ArrowRight aria-hidden className="size-4"/></Link>
    </div>
    {!risks.length?<p className={caption}>{l.noPairs}</p>:risks.map(r=>
      <div key={r.target} className="grid min-w-0 gap-1 rounded-control border border-border bg-card px-3 pb-3">
        <Link className={link} href={url+'&base='+r.base+'&catalog='+r.target}>
          {r.service} · {r.from} → {r.to} · {r.code} · {t('metrics.review.'+r.audience)}
        </Link>
        <p className={cn('font-medium',!!r.breaking&&'text-destructive')}>
          {l[r.breaking?'bad':r.review||r.legacy?'uncertain':r.docs?'gaps':'clear']}
        </p>
        <dl className="mt-2 grid grid-cols-1 gap-x-5 gap-y-2 text-sm tablet:grid-cols-2">
          {filters.map(([k])=><div key={k} className="flex items-baseline justify-between gap-2 border-t border-border pt-1">
            <dt className={caption}>{l[k]}</dt>
            <dd className={cn('font-semibold tabular-nums',k==='breaking'&&!!r[k]&&'text-destructive')}>{r[k]}</dd>
          </div>)}
        </dl>
      </div>)}
    <p className={caption}>{l.pilot}</p>
  </section>;
}

export async function ApiComparison({staff,query}:Props){
  const {t}=await metricsText();
  const l=t.raw('metrics.p1.versionsDiff') as Labels;
  const key=(k:string)=>firstParam(query[k])||undefined;
  const report=await apiComparison(staff,{base:key('base'),target:key('catalog'),release:key('release')}).catch(e=>{
    if(!isHdkError(e))throw e;
    return null;
  });
  const {target,base,draft,assigned}=report??{};
  const params=carry(query,{tab:'compare',...draft&&{release:draft.id}});
  const back=path+'?'+carry(query,{tab:'review',...target&&{catalog:target.id}});
  const selected=assigned&&assigned.target===target?.id&&assigned.base===base?.id;
  const version=(id:string)=>report?.catalogs.find(c=>c.id===id)?.version;
  return <section data-content-report="api" data-api-diff className="grid min-w-0 gap-4 wrap-anywhere">
    <div className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="flex items-center gap-2 text-base font-semibold"><GitCompareArrows aria-hidden className="size-5 shrink-0 text-link"/>{l.title}</h2>
        <Link className={link} href={back}><ArrowLeft aria-hidden className="size-4"/>{t('metrics.p1.catalog')}</Link>
      </div>
      {target&&report&&<>
        <VersionPicker key={target.id+base?.id} initial={target.id} baseline={base?.id} carry={params} labels={l}
          choices={report.catalogs.map(c=>({
            id:c.id,family:JSON.stringify([c.space,c.service,c.audience]),complete:c.complete,
            version:c.version+' · '+c.tag,
            name:[c.service,c.version,c.tag,c.code,t('metrics.review.'+c.audience)].join(' · '),
          }))}/>
        <p className={caption}>{l.auto}</p>
      </>}
      {report?.status!=='ready'&&<Alert tone={report?'info':'danger'} live={false}>
        {l[report?.status??'notAvailable']}
        {report?.legacy.map(id=><p key={id}>{version(id)} · {t('metrics.p1.expected')} {report.catalogs.find(c=>c.id===id)?.expected}</p>)}
      </Alert>}
      {draft&&<div data-pair className="flex flex-wrap items-center justify-between gap-x-4 border-t border-border pt-2">
        <div>
          <Link data-draft className={link} href={'/agent/metrics/releases?'+carry(query,{tab:'review',release:draft.id})}>
            {l.release} {draft.version}<ArrowRight className="size-4" aria-hidden/>
          </Link>
          {base&&target&&<p className="text-sm font-medium">{target.service} · {base.version} → {target.version}</p>}
          {assigned&&<p className={caption}>{selected?l.assigned:l.replaces+' · '+version(assigned.base)+' → '+version(assigned.target)}</p>}
        </div>
        {base&&target?.complete&&<ReviewForm save={submit} labels={{save:l[selected?'detach':assigned?'replace':'assign']!,
          success:t('metrics.p1.saved'),error:t('metrics.p1.failure')}}>
          {Object.entries({task:'pair',id:draft.id,revision:draft.revision,base:base.id,target:target.id,active:String(!selected)})
            .map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
        </ReviewForm>}
      </div>}
    </div>
    {report&&base&&target?.complete&&<Changes report={report} query={query} labels={l}
      url={path+'?'+params+'&catalog='+target.id+'&base='+base.id}/>}
  </section>;
}

async function Changes({report:r,query,labels:l,url}:{report:Report;query:MetricsQuery;labels:Labels;url:string}){
  const {t}=await metricsText();
  const risk=firstParam(query.risk);
  const kinds=['all','added','changed','removed'] as const;
  const filter=filters.find(([key])=>key===risk)?.[0]??kinds.find(k=>k===risk)??'all';
  const matches=r.rows.filter(row=>filter==='all'||row.change===filter||
    (filter==='articles'?row.articles.length:filter==='docs'?row.docRisk:row.risk===filter));
  const pages=Math.max(1,Math.ceil(matches.length/10));
  const page=Math.max(1,Math.min(Number.parseInt(firstParam(query.page)??'',10)||1,pages));
  const go=(key:string,n=1)=>url+'&risk='+key+'&page='+n+'#changes';
  return <section id="changes" className={cn(panel,'scroll-mt-20')}>
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
      <h3 className="font-semibold">{r.target!.service} · {r.base!.version} → {r.target!.version}</h3>
      <span className={caption}>{r.target!.code} · {t('metrics.review.'+r.target!.audience)}</span>
    </div>
    <Alert tone={r.breaking?'danger':'info'} live={false}>
      <strong>{l[r.breaking?'bad':r.review||r.legacy.length?'uncertain':r.docs?'gaps':'clear']}</strong>
      {!!r.breaking&&<p>{l.badHint}</p>}
    </Alert>
    <nav aria-label={l.detail} className="grid min-w-0 grid-cols-2 gap-2 tablet:grid-cols-4">
      {filters.map(([k,Icon])=><Link href={go(k)} key={k} data-filter={k} aria-current={k===filter?'page':undefined}
        className={cn('flex min-w-0 flex-col justify-between gap-2 rounded-control border px-2 py-3 text-xs hover:border-ring tablet:px-3 tablet:text-sm',focus,
          k===filter?'border-ring bg-selected text-selected-foreground':'border-border hover:bg-card-soft')}>
        <span className="flex flex-wrap items-center justify-between gap-1">
          <strong className={cn('text-figure tabular-nums',k==='breaking'&&!!r[k]&&'text-destructive')}>{r[k]}</strong>
          <Icon className="size-5 shrink-0 text-secondary-foreground" aria-hidden/>
        </span>
        <span className="font-medium">{l[k]}</span>
      </Link>)}
    </nav>
    <details className={caption}><summary className={cn('cursor-pointer rounded-control font-medium text-link hover:underline',focus)}>{l.scope}</summary>
      <p className="mt-2">{l.scopeHint}</p>
    </details>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h3 className="font-semibold">{l.detail} · {matches.length}</h3>
      <nav className="grid w-full grid-cols-2 gap-1 tablet:flex tablet:w-auto tablet:flex-wrap" aria-label={l.all}>
        {kinds.map(k=><Link className={cn(link,'justify-center rounded-control px-2',focus,filter===k&&'bg-selected text-selected-foreground')} key={k}
          data-filter={k} href={go(k)} aria-current={filter===k?'page':undefined}>
          {l['kind_'+k]} · {k==='all'?r.rows.length:r.rows.filter(row=>row.change===k).length}
        </Link>)}
      </nav>
    </div>
    {!matches.length?<p className={caption}>{r.rows.length?t('kb.list.empty.filteredTitle'):l.noChange}</p>:
      <div className="min-w-0 divide-y divide-border border-y border-border">
        {matches.slice((page-1)*10,page*10).map(row=><Method key={url+filter+row.key} row={row} query={query}
          l={l} catalog={row.change==='removed'?r.base!.id:r.target!.id}/>)}
      </div>}
    {pages>1&&<div className="flex flex-wrap items-center justify-center gap-4">
      {page>1&&<Link className={link} href={go(filter,page-1)}>{t('metrics.review.back')}</Link>}
      <span className="tabular-nums">{page} / {pages}</span>
      {page<pages&&<Link className={link} href={go(filter,page+1)}>{t('metrics.review.next')}</Link>}
    </div>}
  </section>;
}

async function Method({row:r,query,l,catalog}:{row:Row;query:MetricsQuery;l:Labels;catalog:string}){
  const {t}=await metricsText();
  const location=(value:string)=>value.startsWith('request ')?l.request+' · '+value.slice(8):
    /^[1-5]|^default/.test(value)?l.response+' · '+value:value;
  const method=(lang:string)=>path+'?'+carry(query,{tab:'review',catalog,method:r.key,lang})+'#api-method';
  return <details data-diff-row={r.risk} className="group min-w-0 py-1">
    <summary className={cn('cursor-pointer list-none rounded-control p-2 hover:bg-card-soft',focus)}>
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <ChevronRight className="size-4 shrink-0 group-open:rotate-90" aria-hidden/>
          <code className="text-sm font-semibold">{r.key}</code>
        </span>
        <span className={cn('rounded-control px-2 py-1 text-xs font-semibold',
          r.risk==='breaking'?'bg-destructive-bg text-destructive-on-bg':'bg-card-soft text-secondary-foreground')}>
          {l['risk_'+r.risk]}
        </span>
      </span>
      <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 ps-6 text-xs text-secondary-foreground">
        <span>{l['r_'+r.reasons[0]!.code]}{r.reasons.length>1?' +'+(r.reasons.length-1):''}</span>
        {!!r.articles.length&&<span>{l.articles} · {new Set(r.articles.map(a=>a.number)).size}</span>}
        {r.docRisk&&<span className="font-medium">{l.docs}</span>}
      </span>
    </summary>
    <div className="grid min-w-0 gap-4 px-2 pt-2 pb-4 text-sm tablet:grid-cols-2">
      <ul className="min-w-0 divide-y divide-border rounded-control bg-card-soft px-3">
        {r.reasons.map((reason,index)=><li className="grid min-w-0 gap-1 py-3" key={index}>
          <span className={cn('font-medium',reason.risk==='breaking'&&'text-destructive')}>{l['r_'+reason.code]}</span>
          {reason.location&&<span className={caption}>{location(reason.location)} · <code>{reason.path}</code></span>}
          {reason.bound&&<code>{reason.bound}</code>}
          {(reason.before!==undefined||reason.after!==undefined||reason.code==='range'||reason.code==='enum')&&
            <code className="flex flex-wrap items-center gap-2">
              <span>{reason.before||l.any}</span><span>→</span><span className="font-semibold">{reason.after||l.any}</span>
            </code>}
        </li>)}
      </ul>
      <div className="flex min-w-0 flex-col gap-2">
        <h4 className="font-semibold">{l.linked}</h4>
        {!r.articles.length&&<p className={caption}>{l.noLinks}</p>}
        {r.articles.map(a=><div key={JSON.stringify([a.number,a.locale,a.section])}>
          <Link className={link} href={`/agent/solutions/${a.number}?locale=${a.locale}`}>№{a.number} · {a.section} · {a.locale.toUpperCase()}</Link>
          <p className={caption}>{l[a.origin]} · {t('metrics.p1.'+(a.valid?a.verdict:'stale'))}</p>
        </div>)}
        {r.invalid&&<p className="font-medium text-destructive">{l.invalid}</p>}
        {!!r.missing.length&&<p className={caption}>{l.missing} · {r.missing.join(', ').toUpperCase()}</p>}
        <div className="flex flex-wrap gap-x-3 border-t border-border">
          {(r.missing.length?r.missing:['ru']).map(lang=><Link key={lang} data-method className={link} href={method(lang)}>
            {l.method} · {lang.toUpperCase()}<ArrowRight aria-hidden className="size-4"/>
          </Link>)}
        </div>
      </div>
    </div>
  </details>;
}
