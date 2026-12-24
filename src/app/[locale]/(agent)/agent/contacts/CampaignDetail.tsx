import { getTranslations } from 'next-intl/server';
import { CalendarClock, ListChecks, Users } from 'lucide-react';
import type { listCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { TextLink } from '@/ui/components/TextLink';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { buttonVariants } from '@/ui/components/button';
import { Fields, root, type View } from './view';
import { Form } from './Form';
import { CampaignConfirm } from './CampaignControls';
import { campaignActions, campaignHref, campaignTone, summarizeTasks, type ReadQuery } from './campaigns';

type Campaign = Awaited<ReturnType<typeof listCampaigns>>[number];

export async function CampaignDetail({v,row,back,offset,q}: {
  v: View; row: Campaign; back: URLSearchParams; offset:number; q:ReadQuery;
}) {
  const {t,extra,d,board,errors} = v;
  const [m,plus,cc,w,detail] = await Promise.all([
    getTranslations('agent.ccCampaign'),getTranslations('agent.ccPlus'),getTranslations('agent.ccNext'),
    getTranslations('agent.ccWork'),getTranslations('agent.ccDetail'),
  ]);
  const reason = (key:string) => key==='noSource' ? plus(key) : ['csv','person','deadline','purpose'].includes(key) ? w(key) : extra(key);
  const {rules, campaignId, status} = row;
  const draft = status === 'draft';
  const stats = summarizeTasks(row.progress);
  const ready = rules.ids.length;
  const excluded = rules.rows.length-ready;
  const expired = +row.dueOn <= +d.now;
  const actions = campaignActions(status,!expired && (!!ready || rules.daily),stats.open,board.allowCampaigns);
  const reasons = new Map<string,number>();
  for (const entry of rules.rows) reasons.set(entry.reason,(reasons.get(entry.reason) ?? 0)+1);
  const selected = q('reason') ?? '';
  const filter = reasons.has(selected) ? selected : '';
  const lines = filter ? rules.rows.filter(r=>r.reason===filter) : rules.rows;
  const start = offset < lines.length ? offset : 0;
  const link = (value:string, page=0) => campaignHref(back,{focus:campaignId,reason:value,page:page ? String(page) : ''})+'#campaign-rows';
  const unassigned = ready - row.forecast.reduce((sum,p)=>sum+p.added,0);
  const source = rules.mode === 'control' || rules.mode === 'renewal' ? plus(rules.mode) : extra(rules.mode);
  const figures: [string,number][] = draft
    ? [[m('volume'),rules.rows.length],[extra('ready'),ready],[m('excluded'),excluded],[t('unassigned'),unassigned]]
    : [[m('tasks'),stats.total],[t('done'),stats.done],[m('openTasks'),stats.open],[m('late'),stats.late]];
  return <>
    <Card className="grid min-w-0 gap-4 p-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold wrap-anywhere">{row.name}</h2>
            <StatusLabel tone={campaignTone(status)}>{extra(status)}</StatusLabel>
          </div>
          <p className="text-sm">{t(row.goal)} · {source}{rules.daily && ' · '+m('daily')}</p>
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><CalendarClock aria-hidden className="size-4 shrink-0"/>{t('due')} · {d.dateTime(row.dueOn)}</p>
        </div>
        {!draft && <Link className={buttonVariants({variant:'secondary'})} href={root+'?campaignId='+campaignId}>
          <ListChecks aria-hidden className="size-4"/>{t('tasks')}
        </Link>}
      </div>
      <dl className="grid min-w-0 grid-cols-2 gap-2 @2xl:grid-cols-4">
        {figures.map(([label,count],i)=><div key={label} className="grid min-w-0 content-start gap-1 rounded-control bg-card-soft p-3">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className={'text-base font-semibold tabular-nums ' + (draft && i===1 ? 'text-label-green-fg' :
            draft && count && i>=2 ? 'text-label-orange-fg' : !draft && i===3 && count ? 'text-destructive-on-bg' : '')}>{count}</dd>
        </div>)}
      </dl>
      {!draft && <div className="grid min-w-0 gap-1">
        {stats.total>0 && <progress className="h-2 w-full accent-primary" max={stats.total} value={stats.done} aria-label={t('done')}/>}
        <p className="text-sm">{t('unassigned')} · {stats.waiting} · {m('cancelledTasks')} · {stats.cancelled}</p>
      </div>}
      {draft && <p className="text-sm">{m('checked')}</p>}
      {!board.allowCampaigns && <Alert live={false}>{m('disabled')}</Alert>}
      {draft && expired && <Alert tone="danger" live={false}>{m('expired')}</Alert>}
      {draft && !ready && !rules.daily && <Alert live={false}>{m('nothing')}</Alert>}
      {draft && unassigned>0 && <Alert live={false}>{m('shared')}</Alert>}
      {stats.open>0 && (status==='active' || status==='paused') && <p className="text-sm text-muted-foreground">{m('finishHint')}</p>}
      {actions.length>0 && <div className="flex flex-wrap items-start gap-2">
        {actions.map(kind=>{
          const button = <Form kind={'campaign.'+kind} label={extra(kind)} errors={errors}>
            <Fields id={campaignId} version={row.version}/>
            <input type="hidden" name="campaignBack" value={back.toString()}/>
          </Form>;
          if (kind==='pause') return <div key={kind}>{button}</div>;
          return <CampaignConfirm key={kind+row.version} title={extra(kind)} name={row.name} close={m('backAction')} danger={kind==='cancel'}
            hint={kind==='launch' ? m('launchHint',{count:ready,excluded}) : kind==='cancel' && draft ? m('cancelDraft') : m(kind+'Hint')}>
            {button}
          </CampaignConfirm>;
        })}
      </div>}
    </Card>
    <div className="grid min-w-0 items-start gap-3 @4xl:grid-cols-2">
      <Card className="grid min-w-0 gap-3 p-4 text-sm">
        <h3 className="flex items-center gap-2 font-semibold"><Users aria-hidden className="size-4 text-link"/>{draft ? plus('forecast') : m('assignment')}</h3>
        <p>{cc(rules.distribution)} · {extra('limit')} · {rules.limit}</p>
        {!rules.team.length && <p>{t('unassigned')}</p>}
        {draft && row.forecast.length>0 && <>
          <p className="text-xs text-muted-foreground">{m('load')}</p>
          {row.forecast.map(person=><div key={person.id} className="flex flex-wrap justify-between gap-1 border-t border-border pt-2">
            <span className="wrap-anywhere">{v.owner(person.id)}</span>
            <strong className="tabular-nums">{person.load} + {person.added} / {person.limit}</strong>
          </div>)}
        </>}
        {!draft && <p className="wrap-anywhere">{rules.team.map(v.owner).join(', ')}</p>}
        {draft && row.daily.length>0 && <details>
          <summary className="cursor-pointer font-medium text-link">{plus('volume')} · {rules.window?.zone ?? 'Asia/Tashkent'}</summary>
          <div className="mt-2 max-h-64 overflow-y-auto">
            {row.daily.map(item=><p key={item.day+item.owner}>{item.day} · {v.owner(item.owner || null)} · {item.count}</p>)}
          </div>
        </details>}
      </Card>
      <Card className="grid min-w-0 gap-2 p-4 text-sm">
        <h3 className="flex items-center gap-2 font-semibold"><CalendarClock aria-hidden className="size-4 text-link"/>{m('schedule')}</h3>
        {rules.window && <p>{rules.window.zone} · {rules.window.from} - {rules.window.until} · {rules.window.days.map(day=>d.weekday(new Date(Date.UTC(2026,11,20+day)),'UTC')).join(', ')}</p>}
        {rules.starts && <p>{plus('start')} · {d.dateTime(new Date(rules.starts))}</p>}
        {rules.ends && <p>{plus('ends')} · {d.dateTime(new Date(rules.ends))}</p>}
        {(rules.mode === 'renewal' || rules.mode === 'control') && <p>{plus('leadDays')} · {rules.leadDays}</p>}
        <p>{plus('priority')} · {rules.priority} · {plus('attempts')} · {rules.attempts} · {plus('hours')} · {rules.hours}</p>
        <p>{plus(rules.success)}{rules.contactLanguage && ' · '+rules.contactLanguage.toUpperCase()}</p>
        {rules.warningMinutes>0 && <p>{detail('alert')} · {rules.warningMinutes}</p>}
      </Card>
    </div>
    <Card id="campaign-rows" className="grid min-w-0 scroll-mt-20 gap-3 p-4">
      <h3 className="font-semibold">{m('audit')} · {lines.length}</h3>
      <nav aria-label={m('audit')} className="flex min-w-0 flex-wrap gap-2">
        {['',...reasons.keys()].map(k=><Link key={k} href={link(k)} aria-current={filter===k?'page':undefined}
          className="inline-flex min-h-control-small max-w-full items-center rounded-control border border-border px-2 text-sm font-medium hover:border-ring aria-[current=page]:border-primary aria-[current=page]:bg-selected aria-[current=page]:text-selected-foreground">
          {k ? reason(k) : t('all')} · {k ? reasons.get(k) : rules.rows.length}
        </Link>)}
      </nav>
      <ol className="min-w-0 divide-y divide-border text-sm">
        {lines.slice(start,start+100).map(r=><li key={r.line} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
          <span className="text-muted-foreground tabular-nums">{r.line}</span>
          {r.orgId && <span className="min-w-0 grow font-medium wrap-anywhere">{v.org(r.orgId)}</span>}
          {r.due && <span className="text-muted-foreground">{d.dateTime(new Date(r.due))}</span>}
          <StatusLabel className="max-w-full whitespace-normal" tone={r.reason==='ready'?'green':r.reason==='blocked'?'danger':'orange'}>{reason(r.reason)}</StatusLabel>
        </li>)}
      </ol>
      <div className="flex justify-between gap-2">
        {start>0 && <TextLink href={link(filter,Math.max(0,start-100))}>{t('previous')}</TextLink>}
        {start+100<lines.length && <TextLink href={link(filter,start+100)}>{t('next')}</TextLink>}
      </div>
    </Card>
  </>;
}
