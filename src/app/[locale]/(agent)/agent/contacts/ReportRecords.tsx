import { ChevronRight } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { Card } from '@/ui/components/card';
import { TextLink } from '@/ui/components/TextLink';
import { toneFor, recordHref } from './desk';
import { records, reportLink } from './report-view';
import { Pager,pageRange,type Section } from './ReportCompare';

export async function ReportNotes({v,report,params}:Section){
  const {t,extra} = v;
  const {totals,operations:op} = report;
  const [s,a] = await Promise.all([getTranslations('agent.ccStats'),getTranslations('agent.ccMetrics')]);
  const pct = (n:number|null)=>n===null ? s('none'):n+'%';
  const link = (rows:string)=>reportLink(params,{panel:'records',rows});
  return <div className="grid min-w-0 gap-3 text-sm @3xl:grid-cols-3">
    <Card className="grid min-w-0 content-start gap-2 p-4">
      <h2 className="font-semibold">{s('plan')}</h2>
      <p>{t('cancelled')} · {totals.cancelled}</p>
      <p>{a('organizations')} · {pct(op.reachOrganizations)}{op.organizations>0 && ' · '+op.contacted+' / '+op.organizations}</p>
      <TextLink href={link('promises')}>{a('promises')} · {op.promises}</TextLink>
      <p>{a('moved')} · {op.rescheduled} · {t('cancelled')} · {op.cancelled}</p>
      <span className={op.overdue?'font-semibold text-destructive-on-bg':''}>{t('overdue')} · {op.overdue}</span>
    </Card>
    <Card className="grid min-w-0 content-start gap-2 p-4">
      <h2 className="font-semibold">{s('reach')}</h2>
      {(['verified','manual'] as const).map(k=>{
        const calls = report.calls.filter(c=>c.verified===(k==='verified'));
        return <p key={k}>{s(k)} · {pct(totals[k])}{calls.length>0 && ' · '+calls.filter(c=>c.reached).length+' / '+calls.length}</p>;
      })}
      <TextLink href={link('exceptions')}>{a('excluded')} · {report.exceptions.length}</TextLink>
    </Card>
    <Card className="grid min-w-0 content-start gap-2 p-4">
      <h2 className="font-semibold">{s('quality')}</h2>
      <p>{a('coverage')} · {pct(op.reviewCoverage)}{op.pairs>0 && ' · '+totals.graded+' / '+op.pairs}</p>
      <span className={op.critical?'font-semibold text-destructive-on-bg':''}>{extra('critical')} · {op.critical}</span>
      <p>{extra('disputed')} · {totals.disputed} · {extra('insufficient')} · {totals.insufficient}</p>
      <TextLink href={link('checks')}>{a('lists')} · {report.checks.length}</TextLink>
      <p>{a('opening')} · {pct(op.opening)} · {a('closing')} · {pct(op.closing)} · {a('exceptions')} · {op.skipped}</p>
    </Card>
  </div>;
}

export async function ReportRecords({v,report,params}:Section) {
  const {d,t,extra,owner,org} = v;
  const [m,s,a] = await Promise.all([getTranslations('agent.ccReport'),getTranslations('agent.ccStats'),getTranslations('agent.ccMetrics')]);
  const key = records.find(k=>k===params.get('rows')) ?? records.find(k=>report[k].length) ?? 'tasks';
  const count = report[key].length;
  const skip = pageRange(params,count);
  function line(id:string,orgId:string,person:string|null,when:Date|null,info:string,status:string,task:boolean,unique=id) {
    const href = recordHref(task?'taskId':'id',id,params);
    return <Link key={unique} href={href}
      className="grid min-w-0 items-center gap-2 p-4 text-sm wrap-anywhere hover:bg-card-soft @2xl:grid-cols-3">
      <span className="grid gap-1"><strong className="text-link">{org(orgId)}</strong>{owner(person)}</span>
      <span>{when && d.dateTime(when)}</span>
      <span className="flex items-center justify-between gap-2">
        <span className={toneFor(status)==='danger'?'text-destructive-on-bg':toneFor(status)==='green'?'text-label-green-fg':''}>{info}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-link"/>
      </span>
    </Link>;
  }
  const end = skip+20;
  return <>
    <nav aria-label={m('records')} className="flex flex-wrap gap-1 bg-card-soft p-2">
      {records.map(k=>
        <Link key={k} href={reportLink(params,{panel:'records',rows:k})}
          className="inline-flex min-h-control-small items-center rounded-control px-2 text-sm hover:underline aria-[current=page]:bg-selected aria-[current=page]:text-selected-foreground"
          aria-current={k===key?'page':undefined}>{m(k)} · {report[k].length}</Link>)}
    </nav>
    {!count && <p className="p-4 text-muted-foreground">{m('emptyGroup')}</p>}
    {key==='tasks' && report.tasks.slice(skip,end).map(r=>line(r.id,r.orgId,r.ownerId,r.initialDueOn,t(r.status),r.status,true))}
    {key==='calls' && report.calls.slice(skip,end).map(r=>line(r.id,r.orgId,r.actorId,r.at,
      m(r.reached?'contact':'miss')+' · '+s(r.verified?'verified':'manual'),r.reached?'done':'',r.kind==='taskId',r.eventId??r.id))}
    {key==='reviews' && report.reviews.slice(skip,end).map(r=>
      <Link key={r.id+r.agentId} href={recordHref('id',r.id,params)+'&agentId='+r.agentId}
        className="grid min-w-0 items-center gap-2 p-4 text-sm wrap-anywhere hover:bg-card-soft @2xl:grid-cols-3">
        <span className="grid gap-1"><strong className="text-link">{org(r.orgId)}</strong>{owner(r.agentId)}</span>
        <span>{r.at && d.dateTime(r.at)} · {t(r.channel)}</span>
        <span className={r.critical?'text-destructive-on-bg':''}>{extra(r.status)}{r.critical && ' · '+extra('critical')}{r.score!==null && ' · '+r.score+'%'}</span>
      </Link>)}
    {key==='promises' && report.promises.slice(skip,end).map(r=>line(r.taskId,r.orgId,r.owner,r.due,
      (!r.finished && r.due<d.now ? t('overdue')+' · ':'')+t(r.status)+' · '+m('current')+' · '+d.dateTime(r.current),!r.finished && r.due<d.now?'overdue':r.status,true,r.id+r.taskId))}
    {key==='checks' && report.checks.slice(skip,end).map(r=>line(r.id,r.orgId,r.owner,r.at,
      a('opening')+' '+(r.opening?'100%':'0%')+' · '+a('closing')+' '+(r.closing?'100%':'0%')+(r.exception?' · '+a('exceptions'):''),'',false))}
    {key==='exceptions' && report.exceptions.slice(skip,end).map(r=>line(r.id,r.orgId,r.actorId,r.at,t(r.outcome),r.outcome,true,r.eventId))}
    <Pager params={params} count={count} v={v}/>
  </>;
}
