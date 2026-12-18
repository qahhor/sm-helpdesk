import { submit } from '../review-actions';
import { DraftApiRisks } from './ApiComparison';
import { cn } from '@/ui/cn';
import { PublishedExamples } from './PublishedExamples';
import { ExampleDetails, ExampleState, type CheckText } from './ExampleDetails';
import { ArrowLeft, FileCheck2, ChevronRight, ListChecks, TriangleAlert, CheckCircle2 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { isHdkError } from '@/modules/hdk/api/content-review';
import { apiReport, materialReport,
  criteria, locales, methodCriteria, marks } from '@/modules/hdk/api/review-policy';
import { releaseEvidence, reasons } from '@/modules/hdk/api/release-evidence';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { listActiveModules } from '@/modules/hdr/api';
import { TICKET_TYPES } from '@/modules/hdt/api';
import { Alert } from '@/ui/components/alert';
import { metricsText, type MetricsQuery } from './load';
import { ReviewForm } from './ReviewForm';
import { periodCarry } from '../sections';

const block='flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-4';
const secondary='text-sm text-secondary-foreground';
const link='inline-flex min-h-control items-center gap-1 text-sm font-medium text-link hover:underline';
const disclosure='cursor-pointer font-medium text-link hover:underline';
const group='mt-3 grid w-full min-w-0 gap-3 tablet:grid-cols-2';
const tab=(current:boolean)=>'inline-flex min-h-control max-w-full items-center gap-1 rounded-control px-3 text-sm wrap-anywhere hover:underline '+
  (current?'bg-selected font-semibold text-selected-foreground':'font-medium text-link');

type Props={report:'documents'|'api'|'releases';query:MetricsQuery;staff:StaffContext};
export async function ReviewWorkspace(props:Props) {
  const {t}=await metricsText();
  const back=`/agent/metrics/${props.report}?${new URLSearchParams(periodCarry(props.query))}`;
  const content=await workspace(props).catch(e=>{
    if(!isHdkError(e)) throw e;
    return <Alert tone="danger">{t('metrics.errors.invalid_input')}</Alert>;
  });
  return <section data-content-report={props.report} data-workspace className="flex min-w-0 flex-col gap-4">
    <Link href={back} className={link}><ArrowLeft className="size-4" aria-hidden />{t('metrics.review.back')}</Link>
    {content}
  </section>;
}

async function workspace({report,query,staff}:Props){
  const {t,locale,share,none,d}=await metricsText();
  const label=(key:string)=>t(`metrics.p1.${key}`);
  const labels={save:label('save'),success:label('saved'),error:label('failure')};
  const key=(k:string)=>firstParam(query[k]);
  const page=key('page');
  const hidden=(name:string,value:string|number)=><input type="hidden" name={name} value={value}/>;
  const base=new URLSearchParams(periodCarry(query));
  base.set('tab','review');
  const url=(v:Record<string,string>)=>`/agent/metrics/${report}?${new URLSearchParams({...Object.fromEntries(base),...v})}`;
  const fields=(keys:readonly string[],values:string[]=[],hasBody=true)=>keys.map((k,i)=><label key={k}>{label(k)}
    <Select name="checks" defaultValue={values?.[i]??'pending'}>{['pending',...marks.filter(m=>m!=='pending'),...(k==='body'&&!hasBody?['noBody']:[])].map(m=><option key={m} value={m}>{label(m)}</option>)}</Select></label>);
  const summary=(items:[string,number,number][])=> <dl className="grid grid-cols-1 divide-y divide-border tablet:grid-cols-3 tablet:divide-x tablet:divide-y-0">
    {items.map(([name,n,base])=><div key={name} className="flex flex-wrap items-center justify-between gap-2 p-3 tablet:flex-col tablet:items-start">
      <dt className={secondary}>{label(name)}</dt>
      <dd className="flex flex-wrap items-baseline gap-2 tabular-nums"><strong className={base?'text-figure':'text-base font-medium text-secondary-foreground'}>{base?share(n*100/base):none}</strong>{base>0&&<span className={secondary}>{n} / {base}</span>}</dd>
    </div>)}</dl>;
  const outcome=(hasVersion:boolean)=><Select name="outcome" aria-label={label('outcome')} required defaultValue="">
    <option value="" disabled>{label('outcome')}</option>
    {hasVersion&&<option value="done">{label('passed')}</option>}
    <optgroup label={label('unaffected')}>
      <option value="newScope">{label('newScope')}</option>
      <option value="otherAudience">{label('otherAudience')}</option>
    </optgroup>
  </Select>;
  const heading=(key:string)=><h2 className="flex items-center gap-2 text-base font-semibold"><FileCheck2 aria-hidden className="size-5 text-link"/>{label(key)}</h2>;
  if(report==='documents') {
    const r=await materialReport(staff,{page,filter:key('filter'),space:key('space')});
    const modules=r.spaces.length?await listActiveModules(staff.actor,locale):[];
    const params=r.args.space?{space:r.args.space}:{space:''};
    const go=(filter:string,n=1)=>url({filter,page:String(n),...(params.space?params:{})});
    return <>
      <div className={block}>
        {heading('accuracy')}
        <p className={secondary}>{label('readyNote')}</p>
        {summary([['coverage',r.checked,r.total],['accuracyRate',r.passed,r.checked],['ready',r.ready,r.total]])}
        <div className="flex flex-wrap gap-1 border-t border-border pt-2">
          {['all','critical','issue','missing','pending','passed','reviewDue'].map(k=><Link key={k} className={tab(r.args.filter===k)} aria-current={r.args.filter===k?'page':undefined} href={go(k)}>
            {label(k==='all'?'allRows':k)} {k==='critical'?r.critical:k==='missing'?r.missing:k==='all'?r.total:''}
          </Link>)}
        </div>
        {!!r.spaces.length&&<details><summary className={disclosure}>{label('scope')}</summary>
          <p className={secondary}>{label('scopeNote')}</p>
          {r.spaces.map(s=><details key={s.space} className="mt-3 border-t border-border pt-2">
            <summary className={disclosure}>{s.code} · {(s.languages??[]).join(', ').toUpperCase()}</summary>
            <ReviewForm save={submit} labels={labels}>{hidden('task','scope')}{hidden('id',s.space)}
              {['uz','en'].map(l=><label key={l}><input type="checkbox" name="languages" value={l} defaultChecked={s.languages?.includes(l)}/> {l.toUpperCase()}</label>)}
              <fieldset className="mt-2 grid w-full min-w-0 gap-2">
                <legend className="font-medium">{label('processes')}</legend>
                <p className={secondary}>{label('processHint')}</p>
                {(s.processes??[]).map(p=><label className="wrap-anywhere" key={JSON.stringify(p)}>
                  <input type="checkbox" defaultChecked name="processes" value={JSON.stringify(p)}/> {p.title} · {t(`ticket.types.${p.type}`)} · {p.moduleId?modules.find(m=>m.moduleId===p.moduleId)?.name??t('metrics.breakdown.unknown'):t('metrics.breakdown.noModule')}
                </label>)}
                <label>{label('process')}<Input name="process" maxLength={64}/></label>
                <div className={group}>
                  <label>{t('metrics.review.module')}<Select name="moduleId"><option value="">{t('metrics.breakdown.noModule')}</option>
                    {modules.map(m=><option value={m.moduleId} key={m.moduleId}>{m.name}</option>)}
                  </Select></label>
                  <label>{label('type')}<Select name="type">
                    {TICKET_TYPES.map(k=><option key={k} value={k}>{t(`ticket.types.${k}`)}</option>)}
                  </Select></label>
                </div>
              </fieldset>
            </ReviewForm>
          </details>)}
        </details>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className={secondary}>{label('rows')} · {r.matched}</span>
        {params.space&&<Link className={link} href={url({})}>{t('kb.list.filters.reset')}</Link>}</div>
      {!r.items.length&&<div className={block}><p>{label('noData')}</p><Link className={link} href={url({})}>{t('kb.list.filters.reset')}</Link></div>}
      {r.items.map(a=><article className={block} key={a.article+a.locale}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <Link className={link} href={url({space:a.space})}>{a.code}</Link>
          <span>{t(`kb.types.${a.type}`)} · {a.locale.toUpperCase()} {a.revision&&t('kb.number',{number:a.revision})}</span>
          <strong className={a.verdict==='critical'?'text-destructive':''}>{label(a.verdict??'pending')}</strong>
        </div>
        <h3 className="font-semibold wrap-anywhere"><Link className="text-link hover:underline" href={`/agent/solutions/${a.number}?locale=${a.locale}`}>
          {t('kb.number',{number:Number(a.number)})} · {a.title||label('missing')}</Link></h3>
        {a.version&&<>
          <p className={secondary}>{!a.valid&&label('stale')+' · '}{label('versionVotes')} · {a.helpful} / {a.votes}
            {a.reviewed&&' · '+d.dateTime(new Date(a.reviewed),'Asia/Tashkent')}</p>
          {a.writable?<details><summary className={disclosure}>{label('inspect')}</summary>
            <ReviewForm save={submit} labels={labels}>{hidden('task','article')}{hidden('id',a.version)}{hidden('fingerprint',a.fingerprint)}
              <div className={group}>
                <label>{label('reference')}<Input required name="reference" maxLength={64} defaultValue={a.reference??''}/></label>
                {fields(criteria,a.checks)}
              </div>
            </ReviewForm>
          </details>:<p className={secondary}>{label('reviewer')}</p>}
        </>}
        {a.tasks.map(task=><div key={task.id} className="border-t border-border pt-3 text-sm">
          <p className={task.late?'text-destructive':'font-medium'}>{label('releaseTask')} · {task.release} · {Number.isFinite(+new Date(task.due))?d.dateTime(new Date(task.due),'Asia/Tashkent'):label('noCalendar')}</p>
          {a.responsible&&<>
            <p className={secondary}>{label('reviewHint')}</p>
            <ReviewForm save={submit} labels={labels}>{hidden('task','finish')}{hidden('id',task.id)}{hidden('version',a.version??'')}
              {outcome(!!a.version)}
            </ReviewForm>
          </>}
        </div>)}
      </article>)}
      <div className="flex flex-wrap justify-center gap-4">
        {r.args.page>1&&<Link className={link} href={go(r.args.filter,r.args.page-1)}>{t('metrics.review.back')}</Link>}
        {r.args.page*12<r.matched&&<Link className={link} href={go(r.args.filter,r.args.page+1)}>{t('metrics.review.next')}</Link>}
      </div>
    </>;
  }
  if(report==='api') {
    const r=await apiReport(staff,{id:key('catalog'),page,locale:key('lang')??'ru'});
    const c=r.selected;
    const a=t.raw('metrics.p1.schemaCheck') as CheckText;
    const states=['invalid','partial','missing','valid'] as const;
    const legacy=r.items.some(i=>!i.quality);
    const counts=Object.fromEntries(states.map(k=>[k,r.items.filter(i=>i.quality?.state===k).length])) as Record<typeof states[number],number>;
    const selected=key('examples');
    const filter=selected&&[...states,'legacy','gaps'].includes(selected)?selected:'all';
    const matches=r.items.filter(i=>filter==='all'||(filter==='gaps'?!!i.quality?.gaps.length:(i.quality?.state??'legacy')===filter));
    const method=key('method');
    const position=method?matches.findIndex(o=>o.key===method):-1;
    const current=position<0?r.page:Math.floor(position/r.perPage)+1;
    const visible=matches.slice((current-1)*r.perPage,current*r.perPage);
    const go=(examples:string,n=1)=>url({catalog:c!.id,lang:r.locale,examples,page:String(n)})+'#api-examples';
    const linked=r.items.filter(i=>i.link?.valid);
    const checked=linked.filter(i=>i.link?.verdict!=='pending');
    const passed=checked.filter(i=>i.link?.verdict==='passed').length;
    return <>
      <div className={block}>
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          {heading('catalog')}
          {c&&<Link data-compare className={link} href={url({tab:'compare',catalog:c.id})}>{label('versionsDiff.compare')}</Link>}
        </div>
        {!r.spaces.length?<p className={secondary}>{label('noManager')}</p>:<details open={!c}><summary className={disclosure}>{label('upload')}</summary>
          <ReviewForm save={submit} labels={labels}>{hidden('task','catalog')}{hidden('locale',r.locale)}
            <div className={group}>
              <label>{label('service')}<Input name="service" required maxLength={64}/></label>
              <label>{label('expected')}<Input name="expected" type="number" required min={1}/></label>
              <label>{label('scopeSpace')}<Select name="space">{r.spaces.map(s=><option key={s.space} value={s.space}>{s.code}</option>)}</Select></label>
              <label>{label('access')}<Select name="audience">{['clients','public','internal'].map(k=><option key={k} value={k}>{t(`metrics.review.${k}`)}</option>)}</Select></label>
              <label className="min-w-0">{a.file} · 900 KB<Input className="cursor-pointer overflow-hidden text-ellipsis px-2 py-1.5 text-sm file:me-3 file:cursor-pointer file:rounded-control file:bg-selected file:px-3 file:py-1.5 file:font-medium file:text-selected-foreground" required type="file" name="file" accept=".yaml,.yml,.json"/></label>
              <label><input type="checkbox" name="confirmed" required/> {label('confirm')}</label>
            </div>
          </ReviewForm>
        </details>}
        {!c?<p className={secondary}>{label('noSource')}</p>:<>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <h3 className="font-semibold wrap-anywhere">{c.service} · {c.version} · {t(`metrics.review.${c.audience}`)}</h3>
            {r.catalogs.length>1&&<details className={secondary}>
            <summary className={disclosure}>{a.versions}</summary>
            <div className="flex max-h-48 flex-wrap gap-1 overflow-auto py-2">
            {r.catalogs.filter(o=>o.id!==c.id).map(o=><Link key={o.id} className={tab(o.id===c.id)} href={url({catalog:o.id,lang:r.locale})} aria-current={o.id===c.id?'page':undefined}>
              {o.service} · {o.version} · {t(`metrics.review.${o.audience}`)}
            </Link>)}
            </div></details>}
          </div>
          <div className="flex flex-wrap gap-1">{locales.map(l=><Link key={l} className={tab(l===r.locale)} aria-current={l===r.locale?'page':undefined} href={url({catalog:c.id,lang:l})}>{l.toUpperCase()}</Link>)}</div>
          {c.complete?summary([['covered',linked.length,r.items.length],['accuracyRate',passed,checked.length],['ready',r.items.filter(i=>i.ready).length,r.items.length]]):
            <Alert tone="info">{label('incomplete')} · {r.items.length} / {c.expected}</Alert>}
        </>}
      </div>
      {c&&<section data-api-checks id="api-examples" className={cn(block,'scroll-mt-16')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 font-semibold"><ListChecks aria-hidden className="size-5 text-link"/>{a.title}</h2>
          <span className={secondary}>{a.all} · {r.items.length}</span>
        </div>
        <p className={secondary}>{a.intro}</p>
        {legacy&&<p className={secondary}>{a.legacyNote}</p>}
        <nav aria-label={a.title} className="grid grid-cols-2 gap-2 tablet:grid-cols-4">
          {states.map(k=><Link key={k} href={go(k)} prefetch={false} data-auto-filter={k} aria-current={filter===k?'page':undefined}
            className={cn('flex min-w-0 flex-col gap-1 rounded-control border p-3 text-sm hover:border-link',
              filter===k?'border-link bg-selected text-selected-foreground':'border-border')}>
            <span className="wrap-anywhere">{a[k]}</span>
            <span className={cn('flex items-center justify-between gap-1 text-figure tabular-nums',k==='invalid'&&counts[k]?'text-destructive':'')}>
              {counts[k]}
              {k==='invalid'&&counts[k]>0&&<TriangleAlert aria-hidden className="size-4"/>}
              {k==='valid'&&counts[k]>0&&<CheckCircle2 aria-hidden className="size-4 text-success"/>}
            </span>
          </Link>)}
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="flex flex-wrap gap-1">
            {(['all','gaps',...(legacy?['legacy'] as const:[])] as const).map(k=>
              <Link key={k} href={go(k)} data-auto-filter={k} className={tab(filter===k)} aria-current={filter===k?'page':undefined}>
                {a[k]} {k==='all'?r.items.length:k==='legacy'?r.items.filter(i=>!i.quality).length:r.items.filter(i=>i.quality?.gaps.length).length}
              </Link>)}
          </div>
          <details className={secondary}><summary className={disclosure}>{a.rules}</summary>
            <p className="mt-2">{a.method}</p><p className="mt-1">{a.limitNote}</p>
          </details>
        </div>
        <PublishedExamples key={c.id+r.locale} id={c.id} locale={r.locale} t={a} legacy={legacy}/>
        {visible.length===0&&<p className={secondary}>{a.none} <Link href={go('all')} className={link}>{t('kb.list.filters.reset')}</Link></p>}
        <div className="min-w-0 divide-y divide-border border-y border-border">
          {visible.map(o=><details key={c.id+r.locale+o.key} open={method===o.key} id={method===o.key?'api-method':undefined}
            name="contract-operation" data-auto-state={o.quality?.state??'legacy'} className="group min-w-0 scroll-mt-24 py-1">
            <summary className="cursor-pointer list-none rounded-control px-2 py-3 hover:bg-card-soft hover:text-link focus-visible:outline-2 focus-visible:outline-ring">
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                <span className="flex min-w-0 grow items-center gap-2">
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-secondary-foreground group-open:rotate-90"/>
                  <code className="text-sm font-semibold wrap-anywhere">{o.key}</code>
                </span>
                <ExampleState quality={o.quality} t={a}/>
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 ps-6 text-xs text-secondary-foreground">
                {o.change&&<span>{label(o.change)}</span>}{o.deprecated&&<span>{label('deprecated')}</span>}
                <span>{a.engineering} · {label(!o.link?'missing':!o.link.valid?'stale':o.link.verdict)}</span>
                {!!o.quality?.gaps.length&&<span>{a.gaps} · {o.quality.gaps.length}</span>}
              </span>
            </summary>
            <div className="grid min-w-0 gap-3 px-2 pt-2 pb-4">
              <ExampleDetails quality={o.quality} t={a}/>
              {o.quality?.state==='invalid'&&o.link?.verdict==='passed'&&<Alert tone="danger" live={false}>{a.dispute}</Alert>}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <h3 className="font-semibold">{a.engineering}</h3>
                {o.link&&<Link className={link} href={`/agent/solutions/${o.link.number}?locale=${r.locale}`}>№{o.link.number} · {o.link.section}</Link>}
              </div>
              <p className={secondary}>{label('linkHint')}</p>
              <ReviewForm save={submit} labels={labels}>{hidden('task','operation')}{hidden('id',c.id)}{hidden('operation',o.key)}{hidden('locale',r.locale)}
                <div className={group}>
                  <label>{label('number')}<Input name="number" type="number" min={1} required defaultValue={o.link?.number}/></label>
                  <label>{label('section')}<Input name="section" required maxLength={380} defaultValue={o.link?.section}/></label>
                  {fields(methodCriteria,o.link?.checks,o.hasBody)}
                </div>
              </ReviewForm>
            </div>
          </details>)}
        </div>
        {(matches.length>r.perPage||current>1)&&<div className="flex flex-wrap items-center justify-center gap-4">
          {current>1&&<Link className={link} href={go(filter,current-1)}>{t('metrics.review.back')}</Link>}
          <span className="tabular-nums">{current} / {Math.max(current,Math.ceil(matches.length/r.perPage))}</span>
          {current*r.perPage<matches.length&&<Link className={link} href={go(filter,current+1)}>{t('metrics.review.next')}</Link>}
        </div>}
        {r.removed.map(o=><p className={secondary} key={o.key}>{label('removed')} · {o.key}</p>)}
      </section>}
    </>;
  }
  const id=key('release');
  if(!id) return null;
  const r=await releaseEvidence(staff,{id});
  const required=r.items?.filter(i=>i.reason==='required')??[];
  const applicable=r.checks.filter(c=>c.verdict!=='unaffected');
  const due=applicable.filter(c=>c.dueNow);
  return <>
    <div className={block}>
      {heading('history')}
      <Link className={link} href={`/agent/releases?edit=${id}`}>{r.version} · {r.day}</Link>
      {!r.published&&<DraftApiRisks staff={staff} id={id} revision={r.revision} query={query}/>}
      {!r.items?<Alert tone="info">{label('notTracked')}</Alert>:<>
        {summary([['classified',r.items.filter(i=>i.reason!=='pending').length,r.items.length],
          ['ready',required.filter(i=>i.ready).length,required.length],['done',applicable.filter(c=>c.done).length,applicable.length]])}
        {r.items.some(i=>i.reason==='pending')?<Alert tone="info">{label('unfinished')}</Alert>:!required.length&&<p>{label('noStepsNeeded')}</p>}
        <h3 className="font-medium">{label('items')}</h3>
        {r.items.map(i=><div key={i.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-2 text-sm">
          <span>{label('item')} {i.position} · {label(i.reason)} {i.reason==='required'&&' · '+label(i.ready?'ready':'missing')}</span>
          {!r.published&&<ReviewForm save={submit} labels={labels}>{hidden('task','classify')}{hidden('id',id)}{hidden('item',i.id)}{hidden('revision',r.revision)}
            <Select name="reason" defaultValue={i.reason} aria-label={label('item')+' '+i.position}>{reasons.map(k=><option value={k} key={k}>{label(k)}</option>)}</Select>
          </ReviewForm>}
        </div>)}
      </>}
    </div>
    {r.published&&r.items&&<div className={block}>
      <h3 className="font-semibold">{label('deadline')} · {due.filter(c=>c.done&&!c.late).length} / {due.length}</h3>
      <p className={secondary}>{label('releaseNote')}</p>
      <Link className={link} href="/agent/metrics/documents?tab=review&filter=reviewDue">{label('accuracy')}</Link>
      {r.checks.map(c=><div key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-2 text-sm">
        <div>
          <Link className={link} href={`/agent/solutions/${c.number}?locale=${c.locale}`}>{t('kb.number',{number:Number(c.number)})} · {c.locale.toUpperCase()}</Link>
          <p>{label(c.verdict)} · {Number.isFinite(+new Date(c.due))?d.dateTime(new Date(c.due),'Asia/Tashkent'):label('noCalendar')}</p>
          {c.late&&c.verdict!=='unaffected'&&<span className="text-destructive">{label('late')}</span>}
        </div>
        {c.writable&&!c.done&&c.verdict==='pending'&&<ReviewForm save={submit} labels={labels}>
          {hidden('task','finish')}{hidden('id',c.id)}{hidden('version',c.version??'')}
          {outcome(!!c.version)}
        </ReviewForm>}
      </div>)}
    </div>}
    {r.impact&&<div className={block}>
      <p className={secondary}>{label('impact')}</p>
      {r.impact.map(row=><div key={String(row.before)} className="flex flex-wrap items-center justify-between gap-3">
        <strong>{label(row.before?'before':'after')} · {row.affected} / {row.total}</strong>
        <span>{label('known')} · {row.versions} / {row.affected}</span>
        <span>{label('problem')} · {row.problems}</span>
      </div>)}
      {!r.impact[0]?.complete&&<p className={secondary}>{label('partial')}</p>}
    </div>}
  </>;
}
