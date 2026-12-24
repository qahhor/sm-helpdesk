import { ArrowDown, ArrowUpDown, Megaphone, Users } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { campaignTone,campaignRoot } from './campaigns';
import { callBuckets, reportLink, type ReportData } from './report-view';
import type { View } from './view';

export type Section = {v:View;report:ReportData;params:URLSearchParams};

export function Meter({value,tone}:{value:number|null;tone:string}) {
  return <svg aria-hidden width="100%" className={'block h-1.5 w-full rounded-chip bg-border '+tone}>
    <rect width={(value ?? 0)+'%'} height="100%" fill="currentColor"/>
  </svg>;
}

export function pageRange(params:URLSearchParams,count:number){
  const skip = Number(params.get('skip'));
  return skip>0 && skip<count && skip%20===0 ? skip : 0;
}

export function Pager({params,count,v}:{params:URLSearchParams;count:number;v:View}){
  if (count<=20) return null;
  const skip = pageRange(params,count);
  return <div className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
    {skip>0 && <TextLink href={reportLink(params,{skip:String(skip-20)})}>{v.t('previous')}</TextLink>}
    <span>{skip+1} - {Math.min(skip+20,count)} / {count}</span>
    {skip+20<count && <TextLink href={reportLink(params,{skip:String(skip+20)})}>{v.t('next')}</TextLink>}
  </div>;
}

export async function Comparison({v,report,params,campaign}:Section & {campaign:boolean}) {
  const m = await getTranslations('agent.ccReport');
  const none = (await getTranslations('agent.ccStats'))('none');
  const Icon = campaign ? Megaphone : Users;
  const columns = ['tasks','plan','reach','quality'] as const;
  const sort = columns.find(k=>k===params.get('sort')) ?? 'tasks';
  const choices = new Map(report.choices.map(c=>[c.id,c] as const));
  const rows = (campaign ? [...report.byCampaign] : [...report.members])
    .sort((a,b)=>(b[sort] ?? -1)-(a[sort] ?? -1) || b.calls-a.calls || b.graded-a.graded || a.id.localeCompare(b.id));
  const skip = pageRange(params,rows.length);
  const name = campaign ? 'campaignId':'ownerId';
  if (!rows.length) return <p className="p-4 text-muted-foreground">{m('emptyGroup')}</p>;
  return <>
    <div className="grid min-w-0 items-center gap-2 bg-card-soft px-4 py-2 text-xs @3xl:grid-cols-6 @3xl:gap-4">
      <h2 className="font-semibold @3xl:col-span-2">{m(campaign?'campaign':'person')}</h2>
      <div className="flex flex-wrap items-center gap-3 @3xl:contents">
        {columns.map(k=>{
          const Mark = sort===k ? ArrowDown : ArrowUpDown;
          return <Link key={k} href={reportLink(params,{sort:k})} title={m('sort')}
            aria-current={sort===k?'true':undefined}
            className="inline-flex min-h-control-small items-center gap-1 font-medium hover:underline aria-[current=true]:text-link">
            {m(k)}<Mark className="size-3.5 shrink-0" aria-hidden/>
          </Link>;
        })}
      </div>
    </div>
    {rows.slice(skip,skip+20).map(row=>{
      const item = campaign ? choices.get(row.id) : null;
      const title = item?.name ?? v.owner(row.id || null);
      return <div key={row.id} className="grid min-w-0 grid-cols-2 items-center gap-4 p-4 text-sm tabular-nums hover:bg-card-soft @3xl:grid-cols-6">
        <div className="col-span-2 flex min-w-0 items-start gap-2">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-control bg-selected text-selected-foreground">
            <Icon aria-hidden className="size-4"/>
          </span>
          <div className="grid min-w-0 justify-items-start gap-1 wrap-anywhere">
            {row.id && params.get(name)!==row.id ?
              <TextLink href={reportLink(params,{[name]:row.id})} variant="standalone" className="font-semibold">
                <span className="sr-only">{m('scope')} </span>{title}
              </TextLink>:<strong>{title}</strong>}
            {item && <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusLabel tone={campaignTone(item.status)}>{v.extra(item.status)}</StatusLabel>
              <TextLink href={campaignRoot+'&focus='+item.id}>{m('campaignCard')}</TextLink>
            </div>}
            {params.get(name)===row.id && <TextLink className="text-xs" href={reportLink(params,{[name]:''})}>{m('viewAll')}</TextLink>}
          </div>
        </div>
        <div className="grid gap-1">
          <span className="text-xs @3xl:hidden">{m('tasks')}</span>
          <strong>{row.tasks}</strong>
          <span className="text-xs text-muted-foreground">{v.t('done')} · {row.done}</span>
          {row.verify>0 && <span className="text-xs text-label-orange-fg">{v.t('verify')} · {row.verify}</span>}
        </div>
        {(['plan','reach','quality'] as const).map(k=>{
          const value = row[k];
          return <div key={k} className="grid min-w-0 gap-1">
            <span className="text-xs @3xl:hidden">{m(k)}</span>
            {value===null ? <span className="text-xs text-muted-foreground">{none}</span> : <>
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <strong>{value}%</strong>
                <span className="text-xs text-muted-foreground">
                  {k==='plan'?row.onTime+' / '+row.tasks:k==='reach'?row.reached+' / '+row.calls:m('graded')+' · '+row.graded}
                </span>
              </div>
              <Meter value={value} tone={k==='plan'?'text-label-blue-fg':k==='reach'?'text-label-teal-fg':'text-label-purple-fg'}/>
            </>}
          </div>;
        })}
      </div>;
    })}
    <Pager params={params} count={rows.length} v={v}/>
  </>;
}

export async function Trends({v,report,params}:Section) {
  const [m,plus] = await Promise.all([getTranslations('agent.ccReport'),getTranslations('agent.ccPlus')]);
  const buckets = callBuckets(params.get('from')!,params.get('to')!,report.calls);
  const max = Math.max(1,...buckets.map(bucket=>bucket.total));
  const skip = pageRange(params,report.trend.length);
  const none = (await getTranslations('agent.ccStats'))('none');
  return <>
    <div className="grid gap-3 p-4">
      <h2 className="font-semibold">{m('activity')}</h2>
      {!report.calls.length ? <p className="text-muted-foreground">{m('emptyGroup')}</p> : <>
        <p className="flex flex-wrap gap-4 text-xs">
          <span className="text-label-blue-fg">● {m('attempts')} · {report.calls.length}</span>
          <span className="text-label-teal-fg">● {m('success')} · {report.totals.reached}</span>
        </p>
        {buckets.map(({from,to,reached,total})=>
          <Link key={from} href={reportLink(params,{from,to,panel:'records',rows:'calls'})}
            className="grid min-h-control-small items-center gap-2 rounded-control text-xs tabular-nums hover:bg-card-soft @md:grid-cols-4">
            <span className="text-link"><span className="sr-only">{m('showPeriod')} </span>
              {v.d.date(from)}{from!==to && ' - '+v.d.date(to)}
            </span>
            <span className="grid gap-1 @md:col-span-2">
              <Meter value={100*total/max} tone="text-label-blue-fg"/>
              <Meter value={100*reached/max} tone="text-label-teal-fg"/>
            </span>
            <span className="text-end">{total ? reached+' / '+total+' · '+Math.round(reached*1000/total)/10+'%':none}</span>
          </Link>)}
      </>}
    </div>
    <h2 className="p-4 font-semibold">{plus('trend')}</h2>
    {!report.trend.length && <p className="p-4 text-muted-foreground">{m('emptyGroup')}</p>}
    {report.trend.slice(skip,skip+20).map(r=>
      <div key={r.month+r.agent+r.channel} className="grid min-w-0 items-center gap-3 p-4 text-sm @2xl:grid-cols-3">
        <span className="wrap-anywhere">{r.month} · {v.owner(r.agent)} · {v.t(r.channel)}</span>
        <div className="grid gap-1"><strong>{r.average}%</strong><Meter value={r.average} tone="text-label-purple-fg"/></div>
        <span>{plus('published')} · {r.count} · {v.extra('critical')} · {r.critical}</span>
      </div>)}
    <Pager params={params} count={report.trend.length} v={v}/>
  </>;
}
