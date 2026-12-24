import { ArrowRight, BookOpenCheck, CheckCircle2, CircleAlert, ClipboardCheck, Languages, ListChecks } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { draftReadiness, releaseEvidence, reasons } from '@/modules/hdk/api/release-evidence';
import { Alert } from '@/ui/components/alert';
import { Select } from '@/ui/components/select';
import { cn } from '@/ui/cn';
import { periodCarry } from '../sections';
import { submit } from '../review-actions';
import { metricsText, type MetricsQuery } from './load';
import { DraftApiRisks } from './ApiComparison';
import { ReviewForm } from './ReviewForm';
import { ReleaseImpact } from './ReleaseImpact';

type Props={staff:StaffContext;id:string;query:MetricsQuery};
type Release=Awaited<ReturnType<typeof releaseEvidence>>;
type Quality=NonNullable<Release['quality']>;
type Labels=Record<string,string>;
const card='grid min-w-0 gap-4 rounded-card border border-border bg-card p-4 text-sm wrap-anywhere';
const link='inline-flex min-h-control max-w-full items-center gap-1 text-sm font-medium wrap-anywhere text-link hover:underline';
const tab=(active:boolean)=>cn(link,'rounded-control px-3',active&&'bg-selected font-semibold text-selected-foreground');
const muted='text-sm text-secondary-foreground';
const route='/agent/metrics/releases';
const hidden=(name:string,value:string|number)=><input type="hidden" name={name} value={value}/>;
const missing=(item:NonNullable<Release['items']>[number])=>item.reason==='required'&&!item.ready;
const proofLabels=['passed','issue','critical','pending'];

function Counters({q,l}:{q:Quality;l:Labels}){
  const total=q.pending+q.classified;
  const stats=[
    ['languages',Languages,q.languages.filter(x=>x.ready).length,q.languages.length],
    ['decisions',ListChecks,q.classified,total],
    ['docs',BookOpenCheck,q.verified,q.required],
  ] as const;
  return <dl className="grid min-w-0 gap-2 tablet:grid-cols-3">
    {stats.map(([key,Icon,n,den])=><div key={key} className="flex min-w-0 flex-wrap items-center justify-between gap-1 rounded-control border border-border bg-card p-3 tablet:flex-col tablet:items-start">
      <dt className="flex items-center gap-2 text-sm text-secondary-foreground">
        <Icon aria-hidden className="size-4 shrink-0"/>{l[key]}
      </dt>
      <dd className="flex min-h-control max-w-full items-center gap-2 font-semibold">
        {den?<><span className="text-lg tabular-nums">{n} / {den}</span>
          {n===den?<CheckCircle2 className="size-4 text-success" aria-hidden/>:<CircleAlert className="size-4 text-secondary-foreground" aria-hidden/>}</>:
          key==='docs'?l[!total||q.pending?'unknown':'noNeed']:'…'}
      </dd>
      {!!den&&<dd className="w-full leading-none"><progress className={cn('h-1.5 w-full appearance-none overflow-hidden rounded-control bg-card-soft [&::-webkit-progress-bar]:bg-card-soft',
        n===den?'[&::-webkit-progress-value]:bg-success [&::-moz-progress-bar]:bg-success':'[&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary')} max={den} value={n} aria-label={l[key]}/></dd>}
    </div>)}
  </dl>;
}

export async function DraftReadiness({staff,id,revision}:Omit<Props,'query'>&{revision:number}){
  const q=await draftReadiness(staff,id,revision);
  if(!q)return null;
  const {t}=await metricsText();
  const l=t.raw('metrics.p1.releaseQuality') as Labels;
  return <section data-release-preview className={cn(card,'gap-2 bg-card-soft p-3')}>
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <h3 className="flex items-center gap-2 font-semibold"><ClipboardCheck className="size-5" aria-hidden/>{l.preflight}</h3>
      <Link className={link} href={route+'?tab=review&release='+id}>{l.open}<ArrowRight className="size-4" aria-hidden/></Link>
    </div>
    <Counters q={q} l={l}/>
    <p className="font-medium">{l[q.state]}{q.pending>0&&' · '+l.pending+' '+q.pending}</p>
  </section>;
}

export async function ReleaseDashboard({staff,id,query}:Props){
  const {t,locale,d}=await metricsText();
  const l=t.raw('metrics.p1.releaseQuality') as Labels;
  const p=(key:string)=>t('metrics.p1.'+key);
  const labels={save:p('save'),success:p('saved'),error:p('failure')};
  const key=(k:string)=>firstParam(query[k])||undefined;
  const r=await releaseEvidence(staff,{id,window:key('window'),module:key('module'),page:key('tickets')});
  const q=r.quality;
  const url=(extra:Record<string,string>)=>{
    const params=new URLSearchParams(periodCarry(query));
    params.set('tab','review');
    params.set('release',id);
    for(const k of ['items','tasks','status','page']){
      const v=key(k);
      if(v)params.set(k,v);
    }
    for(const [k,v] of Object.entries(extra))params.set(k,v);
    return route+'?'+params;
  };
  const filter=['pending','gaps'].find(k=>k===key('items'))??'all';
  const items=r.items??[];
  const filtered=items.filter(i=>filter==='pending'?i.reason==='pending':filter==='gaps'?missing(i):true);
  const article=(number:string,lang:string)=>'/agent/solutions/'+number+'?locale='+lang;
  const published=r.published;
  return <>
    <section className={card} data-release-quality>
      <div className="flex flex-wrap items-start justify-between gap-x-3">
        <div>
          <p className={muted}>{t('metrics.review.'+(published?'published':'draft'))} · {t('metrics.review.'+r.audience)} · {r.day}</p>
          <h2 className="mt-1 text-base font-semibold">{l.dashboard} · {r.version}</h2>
        </div>
        <Link className={link} href={'/agent/releases?edit='+id}>{l.edit}<ArrowRight aria-hidden className="size-4"/></Link>
      </div>
      {published&&<nav className="flex flex-wrap gap-x-4 border-y border-border">
        {q&&<Link href={url({})+'#release-items'} className={link}>{l.snapshot}</Link>}
        {!!r.checks.length&&<Link href={url({})+'#release-checks'} className={link}>{l.follow}</Link>}
        <Link href={url({})+'#release-impact'} className={link}>{l.impact}</Link>
      </nav>}
      {!q?<Alert live={false}>{p('notTracked')}</Alert>:<>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{l[published?'snapshot':'preflight']}</h3>
          <span className={muted}>{l[published?'snapshotDate':'asOf']} · {d.dateTime(new Date(r.snapshot??r.now),'Asia/Tashkent')}</span>
        </div>
        <Counters q={q} l={l}/>
        <Alert live={false} tone={q.state==='ready'?'success':'info'}>
          <strong>{l[q.state]}</strong>
          {!!q.pending&&<p>{p('unfinished')}</p>}
          {!q.pending&&!q.required&&!!items.length&&<p>{p('noStepsNeeded')}</p>}
        </Alert>
        <div className="grid gap-2">
          {q.languages.map(lang=><div key={lang.locale} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-control bg-card-soft px-3 py-2">
            <span className="flex items-center gap-3"><strong>{lang.locale.toUpperCase()}</strong>
              <span className={muted}>{l.translation} · {items.length-lang.missing} / {items.length}</span>
            </span>
            <span className="flex items-center gap-1.5 font-medium">
              {lang.ready?<CheckCircle2 aria-hidden className="size-4 shrink-0 text-success"/>:<CircleAlert aria-hidden className="size-4 shrink-0"/>}
              {lang.ready?l.copyOk:[!lang.title&&l.missingTitle,(!items.length||lang.missing>0)&&l.missingCopy].filter(Boolean).join(' · ')}
            </span>
          </div>)}
        </div>
        <div className="grid min-w-0 scroll-mt-20 gap-2" id="release-items">
          <h3 className="font-semibold">{p('items')} · {filtered.length}</h3>
          {!published&&<p className={muted}>{l.classify}</p>}
          <nav aria-label={p('items')} className="flex flex-wrap gap-1">
            {(['all','pending','gaps'] as const).map(k=><Link key={k} data-item-filter={k} className={tab(filter===k)}
              aria-current={filter===k?'page':undefined} href={url({items:k})+'#release-items'}>
              {l[k]} · {k==='all'?items.length:k==='pending'?q.pending:q.required-q.verified}
            </Link>)}
          </nav>
          {!filtered.length&&<p className={muted}>{l.noMatch}</p>}
          {filtered.map(i=>{
            const copy=i.text[locale]??i.text.ru??Object.values(i.text)[0];
            const absent=q.languages.filter(lang=>!i.translated.includes(lang.locale));
            return <article key={i.id} data-release-item className="grid min-w-0 gap-2 border-t border-border pt-3 pb-2">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h4 className="font-semibold">{items.indexOf(i)+1}. {copy||l.missingCopy}</h4>
                {i.number&&<Link className={link} href={article(i.number,locale)}>№{i.number}<ArrowRight className="size-4" aria-hidden/></Link>}
              </div>
              {!!absent.length&&<p className="text-destructive">{l.missingCopy} · {absent.map(a=>a.locale.toUpperCase()).join(', ')}</p>}
              {published?<p className={muted}>{p(i.reason)}{i.reason==='required'&&' · '+(i.ready?p('passed'):l.gaps)}</p>:
              <ReviewForm key={i.id+i.reason} save={submit} labels={labels}>{hidden('task','classify')}{hidden('id',id)}{hidden('item',i.id)}{hidden('revision',r.revision)}
                <label className="grid min-w-0 gap-1 font-medium">{l.decision}
                  <Select name="reason" defaultValue={i.reason}>{reasons.map(k=><option key={k} value={k}>{p(k)}</option>)}</Select>
                </label>
              </ReviewForm>}
              {i.reason==='required'&&(i.hidden?<p>{l.hidden}</p>:!i.proof?<p className={muted}>{l.legacy}</p>:
                Object.values(i.proof).every(value=>value==='unlinked')?
                  <Link className={link} href={'/agent/releases?edit='+id}>{l.unlinked} · {Object.keys(i.proof).join(', ').toUpperCase()}<ArrowRight className="size-4" aria-hidden/></Link>:
                <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-control bg-card-soft px-3 py-2">
                  {Object.entries(i.proof).sort().map(([lang,state])=>{
                    const value=<span>{lang.toUpperCase()} · {proofLabels.includes(state)?p(state):l[state]}</span>;
                    return i.number?<Link key={lang} className={cn(link,state==='critical'&&'text-destructive')} href={article(i.number,lang)}>{value}<ArrowRight className="size-4 shrink-0" aria-hidden/></Link>:
                      <span key={lang} className="font-medium">{value}</span>;
                  })}
                </div>)}
            </article>;
          })}
        </div>
      </>}
      {!published&&<DraftApiRisks staff={staff} id={id} revision={r.revision} query={query}/>}
    </section>
    {published&&<>
      <ReleaseImpact staff={staff} r={r} url={url} l={l}/>
      {(q||!!r.checks.length)&&<FollowUp r={r} l={l} url={url} current={key('tasks')}/>}
    </>}
  </>;
}

async function FollowUp({r,l,url,current}:{r:Release;l:Labels;url:(v:Record<string,string>)=>string;current?:string}){
  const {t,d}=await metricsText();
  const p=(k:string)=>t('metrics.p1.'+k);
  const labels={save:p('save'),success:p('saved'),error:p('failure')};
  const counts=r.totals;
  const filters=['all','active','overdue','complete','excluded'] as const;
  const selected=filters.find(k=>k===current)??'all';
  const filtered=r.checks.filter(c=>selected==='active'?c.verdict==='pending':selected==='overdue'?c.late&&c.verdict==='pending':
    selected==='complete'?c.done:selected==='excluded'?c.verdict==='unaffected':true);
  return <section id="release-checks" className={cn(card,'scroll-mt-20')} data-release-checks>
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <h3 className="text-base font-semibold">{l.follow}</h3>
      <Link className={link} href="/agent/metrics/documents?tab=review&filter=reviewDue">{l.read}<ArrowRight className="size-4" aria-hidden/></Link>
    </div>
    {!r.checks.length?<p className={muted}>{l.noTasks}</p>:<>
      <dl className="grid gap-x-5 gap-y-2 tablet:grid-cols-2">
        {[[p('deadline'),counts.due?counts.timely+' / '+counts.due:null],
          [p('done'),counts.applicable?counts.done+' / '+counts.applicable:null],
          [l.overdue,counts.overdue],[l.late,counts.late],[l.future,counts.future],[l.excluded,counts.excluded]
        ].map(([title,value])=><div key={title} className="flex justify-between gap-2 border-b border-border py-1">
          <dt className={muted}>{title}</dt>
          <dd className={cn('shrink-0 font-semibold tabular-nums',title===l.overdue&&!!counts.overdue&&'text-destructive')}>{value??t('metrics.none')}</dd>
        </div>)}
      </dl>
      <p className={muted}>{p('releaseNote')}</p>
      <nav className="flex flex-wrap gap-1" aria-label={l.follow}>
        {filters.map(k=><Link className={tab(k===selected)} key={k} href={url({tasks:k})+'#release-checks'}
          aria-current={selected===k?'page':undefined}>{l[k]}</Link>)}
      </nav>
      {!filtered.length&&<p className={muted}>{l.noMatch}</p>}
      {filtered.map(c=><div key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <div>
          <Link className={link} href={`/agent/solutions/${c.number}?locale=${c.locale}`}>{t('kb.number',{number:Number(c.number)})} · {c.locale.toUpperCase()}</Link>
          <p>{p(c.verdict)} · {Number.isFinite(+new Date(c.due))?d.dateTime(new Date(c.due),'Asia/Tashkent'):p('noCalendar')}</p>
          {c.late&&c.verdict!=='unaffected'&&<span className="text-destructive">{p('late')}</span>}
        </div>
        {c.writable&&c.verdict==='pending'&&<ReviewForm save={submit} labels={labels}>
          {hidden('task','finish')}{hidden('id',c.id)}{hidden('version',c.version??'')}
          <Select name="outcome" aria-label={p('outcome')} required defaultValue="">
            <option value="" disabled>{p('outcome')}</option>
            {c.version&&<option value="done">{p('passed')}</option>}
            <optgroup label={p('unaffected')}>
              <option value="newScope">{p('newScope')}</option>
              <option value="otherAudience">{p('otherAudience')}</option>
            </optgroup>
          </Select>
        </ReviewForm>}
      </div>)}
    </>}
  </section>;
}
