import { ArrowLeft, ArrowUpRight, CheckCircle2, ChevronRight, History, ListChecks, TriangleAlert } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { namesOf } from '@/modules/hdu/api';
import { isHdkError } from '@/modules/hdk/api/content-review';
import { type InventoryKind, inventoryReport } from '@/modules/hdk/api/inventory-review';
import { Select } from '@/ui/components/select';
import { Alert } from '@/ui/components/alert';
import { cn } from '@/ui/cn';
import { periodCarry } from '../sections';
import { inventorySources } from '../inventory-sources';
import { submit } from '../review-actions';
import { ReviewForm } from './ReviewForm';
import { metricsText, type MetricsQuery } from './load';

const criteria: Record<InventoryKind, [string,string,string]> = {
  glossary: ['invMeaning','invLocale','invTerms'],
  templates: ['invCreate','invFields','invLocale'],
  blocks: ['invAudience','invConsent','invUsage'],
  files: ['invFile','invPrivacy','invAudience'],
  images: ['invPrivacy','invVersion','invLocale'],
  links: ['invTarget','invAudience','invLocale'],
  context: ['invScreen','invAudience','invLocale'],
  playbooks: ['invScreen','invRule','invAction'],
  replies: ['invScreen','invFields','invAction'],
  macros: ['invScreen','invFields','invAction'],
  channel: ['invConsent','invFields','invAction'],
  problems: ['invState','invBypass','invAction'],
  notices: ['invTiming','invAudience','invConsent'],
  mailings: ['invTiming','invLocale','invConsent'],
  policy: ['invDate','invFiles','invLegal'],
};

function destination(kind:InventoryKind, id:string, target:string|null, locale:string|null) {
  switch (kind) {
    case 'glossary': return '/agent/kb/glossary#term-'+id;
    case 'templates': return '/agent/kb/templates/'+id;
    case 'blocks': return '/agent/kb/blocks/'+id;
    case 'images': return '/agent/kb/media?mediaId='+id+'#media-'+id;
    case 'files':
    case 'links':
    case 'context': return '/agent/solutions/'+target+(locale?'?locale='+locale:'');
    case 'playbooks': return '/agent/playbooks#playbook-'+id;
    case 'replies': return '/agent/settings/templates/'+id;
    case 'macros': return '/agent/settings/macros/'+id;
    case 'channel': return '/agent/settings/channels';
    case 'problems':
    case 'mailings': return '/agent/problems/'+target;
    case 'notices': return '/agent/announcements#notice-'+id;
    case 'policy': return '/legal/privacy';
  }
}

const panel='scroll-mt-16 flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-4';
const caption='text-sm text-secondary-foreground';
const action='inline-flex min-h-control items-center gap-1 text-sm font-medium text-link hover:underline';
const disclosure='cursor-pointer py-2 text-sm font-medium text-link hover:underline';
const hidden=(name:string,value:string)=><input type="hidden" name={name} value={value}/>;
const upper=(k:string)=>k.charAt(0).toUpperCase()+k.slice(1);
const path='/agent/metrics/documents';

export async function SupportingMaterials({staff,query}:{staff:StaffContext;query:MetricsQuery}) {
  const {t,none,d,share}=await metricsText();
  const label=(key:string)=>t(`metrics.p1.${key}`);
  const title=(kind:InventoryKind)=>label('invKind'+upper(kind));
  const base=new URLSearchParams(periodCarry(query));
  const href=(kind?:InventoryKind,filter='all',page=1,loose=0)=>{
    const params=new URLSearchParams(base);
    params.set('tab','inventory');
    if(kind)params.set('kind',kind);
    if(filter!=='all')params.set('state',filter);
    if(loose)params.set('loose',String(loose));
    if(page>1)params.set('page',String(page));
    return `${path}?${params}`;
  };
  const result=await inventoryReport(staff,inventorySources,{
    kind:firstParam(query.kind), filter:firstParam(query.state), page:firstParam(query.page), loose:firstParam(query.loose),
  }).catch(error=>{
    if(!isHdkError(error))throw error;
    return null;
  });
  const nav=<Link className={action} href={result?.detail||!result?href():path+(base.size?'?'+base:'')}>
    <ArrowLeft aria-hidden className="size-4"/>{result?.detail||!result?label('inventory'):t('metrics.review.registry')}
  </Link>;
  if(!result)return <>{nav}<Alert tone="info">{label('invUnavailable')}</Alert></>;
  const {detail:r,rows,errors,bundle,admin,unlinked,args,filters,pageSize}=result;
  const method=<details className={caption}>
    <summary className={disclosure}>{label('invMethod')}</summary>
    <p>{label('invMethodNote')}</p>
  </details>;
  const rate=(ready:number,total:number)=>total?share(100*ready/total):none;
  if(!r) return <section className="flex min-w-0 flex-col gap-3" data-inventory>
    {nav}
    <div className={panel}>
      <h2 className="flex items-center gap-2 font-semibold"><ListChecks className="size-5 text-link" aria-hidden/>{label('inventory')}</h2>
      <p className={caption}>{label('invSubtitle')}</p>
      {method}
      {errors.length>0&&<Alert tone="danger">{label('technical')} · {errors.map(title).join(', ')}</Alert>}
      <div className="hidden grid-cols-12 gap-2 text-sm text-secondary-foreground tablet:grid">
        <span className="col-span-4">{label('invTypes')}</span>
        {['invReady','invUnreviewed','invCritical','invGaps'].map(k=><span className="col-span-2 text-center" key={k}>{label(k)}</span>)}
      </div>
      {rows.map(row=><div key={row.kind} data-kind={row.kind} className="grid min-w-0 grid-cols-3 items-center gap-2 border-t border-border py-2 text-sm tablet:grid-cols-12">
        <Link href={href(row.kind)} prefetch={false} className={cn(action,'col-span-2 justify-between tablet:col-span-4')}>
          {title(row.kind)}<ChevronRight aria-hidden className="size-4 shrink-0"/>
        </Link>
        <Link className="flex min-h-control flex-col items-center justify-center gap-1 tabular-nums hover:underline tablet:col-span-2" aria-label={title(row.kind)+' · '+label('invReady')+' '+row.ready+' / '+row.total} prefetch={false} href={href(row.kind,'ready')}>
          <span className="text-xs text-secondary-foreground tablet:sr-only">{label('invReady')}</span>
          {row.total?<><strong>{rate(row.ready,row.total)}</strong>
            <span className="text-xs text-secondary-foreground">{row.ready} / {row.total}</span>
          </>:<span className="text-xs text-secondary-foreground">{none}</span>}
        </Link>
        {(['unreviewed','critical','gaps'] as const).map(k=><Link key={k} href={href(row.kind,k)} prefetch={false} aria-label={title(row.kind)+' · '+label('inv'+upper(k))+' '+row[k]}
          className={cn('flex min-h-control flex-col items-center justify-center gap-1 text-center hover:underline tablet:col-span-2',
            !row[k]?'text-secondary-foreground':k==='critical'?'font-semibold text-destructive':'font-medium text-link')}>
          <span className="text-xs tablet:sr-only">{label('inv'+upper(k))}</span>
          <span className="flex items-center gap-1 tabular-nums">{!!row[k]&&k==='critical'&&<TriangleAlert aria-hidden className="size-4"/>}{row[k]}</span>
        </Link>)}
      </div>)}
      {admin&&!bundle&&!errors.includes('policy')&&<p className={caption}>{label('invOff')}</p>}
    </div>
  </section>;

  const names=await namesOf(staff.actor,r.items.flatMap(row=>[...(row.owner?[row.owner]:[]),...row.history.map(h=>h.reviewer)]));
  const checks=criteria[r.kind];
  const saveLabels={save:label('save'),success:label('saved'),error:label('invMoved')};
  const heading=title(r.kind);
  return <section className="flex min-w-0 flex-col gap-3" data-inventory>
    {nav}
    <div className={panel}>
      <h2 className="flex flex-wrap items-center justify-between gap-2 font-semibold">{heading}
        <span className={caption}>{label('invAll')} · {r.total}</span>
      </h2>
      <dl className="grid gap-3 tablet:grid-cols-3">
        {([['invReady',r.ready],['invChecked',r.checked],['invWorking',r.working]] as const).map(([key,n])=>
          <div key={key} className="flex flex-wrap items-center justify-between gap-1 tablet:flex-col tablet:items-start">
            <dt className={caption}>{label(key)}</dt>
            <dd className="flex items-baseline gap-2 tabular-nums">
              <strong className={r.total?'text-figure':'font-medium'}>{rate(n,r.total)}</strong>
              {!!r.total&&<span className={caption}>{n} / {r.total}</span>}
            </dd>
            {!!r.total&&<svg aria-hidden="true" viewBox="0 0 100 2" preserveAspectRatio="none" className="h-1.5 w-full rounded-control">
              <rect width="100" height="2" className="fill-border"/>
              <rect width={100*n/r.total} height="2"
                className={key==='invReady'?'fill-success':key==='invChecked'?'fill-link':'fill-muted-foreground'}/>
            </svg>}

          </div>)}
      </dl>
      {method}
      {r.kind==='policy'&&bundle&&<>
        <p className={caption}>{label('policyHint')}</p>
        <details><summary className={disclosure}>{label('invHash')}</summary>
          {bundle.files.map(f=><p key={f.locale} className="wrap-anywhere text-xs">{f.locale.toUpperCase()} · <code>{f.hash}</code></p>)}
        </details>
      </>}
      <div className="flex flex-wrap gap-1 border-t border-border pt-2">
        {filters.map(k=><Link key={k} data-filter={k} prefetch={false} aria-current={args.filter===k?'page':undefined}
          href={href(r.kind,k)} className={cn('inline-flex min-h-control items-center gap-1 rounded-control px-3 text-sm hover:underline',
            args.filter===k?'bg-selected font-semibold text-selected-foreground':'text-link')}>
          {label('inv'+upper(k))} <span className="tabular-nums">{k==='all'?r.total:r[k]}</span>
        </Link>)}
      </div>
    </div>
    {unlinked&&unlinked.total>0&&<details className={panel} open={firstParam(query.loose)!==undefined}>
      <summary className={disclosure}>{label('invUnlinked')} · {unlinked.total}</summary>
      <p className={caption}>{label('invUnlinkedNote')}</p>
      <ul className="mt-2 divide-y divide-border">
        {unlinked.items.map(item=><li key={item.id}>
          <Link className={action} prefetch={false} href={destination(r.kind,item.id,item.dest,null)}>
            {item.label||heading} · <code>{item.id.slice(-8)}</code><ArrowUpRight className="size-4" aria-hidden/>
          </Link>
        </li>)}
      </ul>
      {(unlinked.total>pageSize||args.loose>1)&&<nav className="flex flex-wrap items-center justify-center gap-4" aria-label={label('invUnlinked')}>
        {args.loose>1&&<Link className={action} href={href(r.kind,args.filter,args.page,args.loose-1)}>{t('metrics.review.back')}</Link>}
        <span>{args.loose} / {Math.max(args.loose,Math.ceil(unlinked.total/pageSize))}</span>
        {args.loose*pageSize<unlinked.total&&<Link className={action} href={href(r.kind,args.filter,args.page,args.loose+1)}>{t('metrics.review.next')}</Link>}
      </nav>}
    </details>}
    {r.items.length===0&&<div className={panel}>
      <p>{r.total?label('noData'):label('invEmpty')}</p>
      {!!r.total&&<Link className={action} href={href(r.kind)}>{t('kb.list.filters.reset')}</Link>}
    </div>}
    {r.items.map(row=>{
      const status=row.verdict??'unreviewed';
      const text=row.label??'';
      const name=r.kind==='playbooks'?t(`ticket.types.${text}`):r.kind==='notices'?heading:text||heading;
      return <article className={panel} key={row.id} data-material={row.id}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="min-w-0 font-semibold wrap-anywhere">{name} {row.lang&&' · '+row.lang.toUpperCase()}</h3>
          <strong data-verdict={status} className={cn('inline-flex items-center gap-1 text-sm',status==='critical'&&'text-destructive')}>
            {status==='critical'&&<TriangleAlert aria-hidden className="size-4"/>}
            {status==='passed'&&<CheckCircle2 aria-hidden className="size-4"/>}
            {status==='unreviewed'?label('invUnreviewed'):label(status)}
          </strong>
        </div>
        <div className={cn(caption,'flex flex-wrap gap-x-4 gap-y-1')}>
          <span>{label('invOwner')} · {row.owner?names.get(row.owner)??none:label('invUnowned')}</span>
          {row.impact!==null&&<span>{label('invImpact')} · {row.impact}</span>}
          <span>{label('invRevision')} · <code>{row.fingerprint.slice(0,10)}</code></span>
          {row.history[0]?.current&&<span>{d.dateTime(new Date(row.history[0].at),'Asia/Tashkent')}</span>}
        </div>
        {row.signal&&<p className="text-sm">{label('inv'+upper(row.signal))}</p>}
        {row.gap&&<p className="flex items-start gap-2 text-sm"><TriangleAlert aria-hidden className="size-4 shrink-0"/>{label(r.kind)}</p>}
        {r.kind==='policy'&&row.checks?.[2]!=='passed'&&<p className={caption}>{label('invNoApproval')}</p>}
        <Link className={action} href={destination(r.kind,row.id,row.dest,row.lang)}>{label('invOpen')}<ArrowUpRight className="size-4" aria-hidden/></Link>
        {row.related.length>0&&<details className="border-t border-border">
          <summary className={disclosure}>{label('invRelated')}</summary>
          <div className="flex flex-wrap gap-x-4">
            {row.related.map(a=><Link key={a.number+a.locale} className={action} prefetch={false}
              href={`/agent/solutions/${a.number}?locale=${a.locale}`}>№{a.number} · {a.locale.toUpperCase()}</Link>)}
          </div>
        </details>}
        {row.editable?<details className="border-t border-border">
          <summary className={disclosure}>{label('invAssess')}</summary>
          {!row.owner&&<p className={caption}>{label('invOwnerNote')}</p>}
          <ReviewForm save={submit} labels={saveLabels}>
            {hidden('task','inventory')}{hidden('kind',r.kind)}{hidden('id',row.id)}
            {hidden('fingerprint',row.fingerprint)}{hidden('previous',row.latest??'')}
            <div className="grid w-full min-w-0 gap-3 py-2">
              {checks.map((key,i)=><label key={key} className="grid min-w-0 items-center gap-2 tablet:grid-cols-2">
                {label(key)}
                <Select name="checks" key={row.latest} defaultValue={row.checks?.[i]??'pending'}>
                  {['pending','passed','issue','critical'].map(k=><option key={k} value={k}>{label(k)}</option>)}
                </Select>
              </label>)}
            </div>
          </ReviewForm>
        </details>:<p className={caption}>{label('invReadOnly')}</p>}
        {row.history.length>0&&<details data-history className="border-t border-border">
          <summary className={disclosure}><History aria-hidden className="me-1 inline size-4"/>{label('invHistory')}</summary>
          {row.history.map((h,i)=><div key={i} className="flex flex-col gap-1 border-t border-border py-2 text-sm">
            <strong>{label(h.current?'invNow':'invOld')} · {label(h.verdict)}</strong>
            <p className={caption}>{names.get(h.reviewer)??none} · {d.dateTime(new Date(h.at),'Asia/Tashkent')}</p>
            {checks.map((key,j)=><p key={key}>{label(key)} · {label(h.checks[j]!)}</p>)}
          </div>)}
        </details>}
      </article>;
    })}
    {(r.matched>pageSize||args.page>1)&&<nav className="flex flex-wrap items-center justify-center gap-4">
      {args.page>1&&<Link className={action} href={href(r.kind,args.filter,args.page-1)}>{t('metrics.review.back')}</Link>}
      <span>{args.page} / {Math.max(args.page,Math.ceil(r.matched/pageSize))}</span>
      {args.page*pageSize<r.matched&&<Link className={action} href={href(r.kind,args.filter,args.page+1)}>{t('metrics.review.next')}</Link>}
    </nav>}
  </section>;
}
