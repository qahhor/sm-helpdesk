import { getTranslations } from 'next-intl/server';
import { ArrowLeft, ChevronRight, FileSpreadsheet, Megaphone, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { notFound } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import type { StaffContext } from '@/modules/hdc/api';
import { contactJobs } from '@/modules/hdt/api/contact-jobs';
import { goals, isHdtError } from '@/modules/hdt/api/contacts';
import { campaignDirectory, listCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { Form, RefreshJobs } from './Form';
import { CampaignBuilder } from './CampaignBuilder';
import { CampaignDetail } from './CampaignDetail';
import { campaignHref, campaignParams, campaignRoot, campaignTone, sources, states, summarizeTasks, type ReadQuery } from './campaigns';
import { Choice, Fields, type View } from './view';

export async function CampaignCreate({q,offset}: {q:ReadQuery;offset:number}) {
  const m = await getTranslations('agent.ccCampaign');
  return <Link href={campaignHref(campaignParams(q,offset),{new:'1'})}
    className={buttonVariants({variant:'primary'})} aria-label={m('create')}>
    <Plus aria-hidden className="size-4"/><span className="max-tablet:sr-only">{m('create')}</span>
  </Link>;
}

export async function Campaigns({ctx,v,q,offset}: {ctx:StaffContext;v:View;q:ReadQuery;offset:number}) {
  const {board,t,d,extra,errors} = v;
  const [m,plus,queue] = await Promise.all([
    getTranslations('agent.ccCampaign'),getTranslations('agent.ccPlus'),getTranslations('agent.ccQueue'),
  ]);
  const enabled = board.allowCampaigns;
  const focus = q('focus');
  const create = q('new') === '1' && !focus;
  const back = campaignParams(q,focus || create ? Number(q('listPage')) : offset);
  const origin = new URLSearchParams(back);
  origin.delete('listPage');
  const previous = campaignHref(origin,{page:back.get('listPage') ?? ''});
  const goBack = <Link href={previous} className="inline-flex min-h-control-small w-fit items-center gap-2 font-medium text-link hover:underline">
    <ArrowLeft aria-hidden className="size-4"/>{m('back')}
  </Link>;
  if (focus) {
    const rows = await listCampaigns(ctx,0,focus).catch(error=>{
      if (isHdtError(error)) notFound();
      throw error;
    });
    if (!rows[0]) notFound();
    return <>{goBack}<CampaignDetail v={v} row={rows[0]} back={back} offset={offset} q={q}/></>;
  }
  if (create) return <>
    {goBack}<h2 className="text-base font-semibold">{m('create')}</h2>
    {enabled ? <CampaignBuilder ctx={ctx} v={v} back={back.toString()}/> : <Alert live={false}>{m('disabled')}</Alert>}
  </>;

  const [catalog, jobs] = await Promise.all([
    campaignDirectory(ctx,{...Object.fromEntries(origin),offset}).catch(error=>{
      if (isHdtError(error)) notFound();
      throw error;
    }),contactJobs(ctx),
  ]);
  const {counts,rows} = catalog;
  const total = [...counts.values()].reduce((sum,n)=>sum+n,0);
  const visible = q('state') ? counts.get(q('state')!) ?? 0 : total;
  const mode = (key:string) => key === 'renewal' || key === 'control' ? plus(key) : extra(key);
  const reset = {href:campaignRoot,label:t('reset')};
  return <>
    {!enabled && <Alert live={false}>{m('disabled')}</Alert>}
    <Card className="grid min-w-0 gap-3 p-3 tablet:p-4">
      <form key={origin.toString()} className="grid min-w-0 items-end gap-3 @md:grid-cols-2 @5xl:grid-cols-5">
        <input type="hidden" name="view" value="campaigns"/>
        {q('state') && <input type="hidden" name="state" value={q('state')}/>}
        <Label className="grid min-w-0 gap-1 @md:col-span-2">
          {m('find')}
          <span className="relative">
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/>
            <Input type="search" name="find" maxLength={100} defaultValue={q('find')} placeholder={m('searchHint')} className="ps-9"/>
          </span>
        </Label>
        <Choice name="purpose" label={t('goal')} empty={t('all')} value={q('purpose')} choices={v.options(goals)}/>
        <Choice name="source" label={m('source')} empty={t('all')} value={q('source')} choices={sources.map(key=>[key,mode(key)])}/>
        <div className="flex flex-wrap items-center gap-2 @max-5xl:col-span-full">
          <SubmitButton className="grow @max-5xl:grow-0">{t('filter')}</SubmitButton>
          {origin.size>0 && <TextLink href={campaignRoot}>{t('reset')}</TextLink>}
        </div>
        <details className="col-span-full min-w-0" open={!!q('member')}>
          <summary className="w-fit cursor-pointer text-sm font-medium text-link">
            <SlidersHorizontal aria-hidden className="mx-1 inline size-4"/>{m('byMember')}
          </summary>
          <div className="max-w-md pt-2"><Choice name="member" label={extra('staff')} empty={t('all')} value={q('member')}
            choices={board.names.map(p=>[p.userId,p.name])}/></div>
        </details>
      </form>
      <nav aria-label={t('status')} className="flex flex-wrap gap-1 border-t border-border pt-3">
        {['',...states].map(state=><Link key={state} href={campaignHref(origin,{state})} aria-current={(q('state') ?? '') === state ? 'page' : undefined}
          className="inline-flex min-h-control-small items-center gap-2 rounded-control px-2 text-sm font-medium hover:bg-card-soft aria-[current=page]:bg-selected aria-[current=page]:text-selected-foreground">
          {state ? extra(state) : t('all')}<span className="text-xs tabular-nums">{state ? counts.get(state) ?? 0 : total}</span>
        </Link>)}
      </nav>
    </Card>

    {!!jobs.length && <section className="grid min-w-0 gap-2" aria-label={m('uploads')}>
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><FileSpreadsheet aria-hidden className="size-4"/>{m('uploads')}</h2>
        <RefreshJobs label={queue('update')}/>
      </div>
      {jobs.map(job=><Card key={job.id} className="grid min-w-0 gap-2 p-4">
        <strong className="wrap-anywhere">{job.name}</strong>
        <p>{queue('upload')} {job.received} / {job.total}</p>
        <label>{queue('processed')} {job.processed} / {job.total}
          <progress className="block w-full accent-primary" value={job.processed} max={job.total}/>
        </label>
        {job.received < job.total && <p>{queue('partial')}</p>}
        <div className="flex flex-wrap items-start gap-2">
          {job.processed === job.total && <Form kind="import.finish" label={queue('finish')} errors={errors}>
            <Fields id={job.id}/><input type="hidden" name="campaignBack" value={back.toString()}/>
          </Form>}
          <Form kind="import.cancel" label={queue('stop')} errors={errors}><Fields id={job.id}/></Form>
        </div>
      </Card>)}
    </section>}

    <Card className="min-w-0 divide-y divide-border">
      <h2 className="px-4 py-3 font-semibold" aria-live="polite">{m('registry')} · {visible}</h2>
      {!rows.length && (origin.size || offset
        ? <EmptyState kind="no-results" text={m('noMatches')} reset={reset}/>
        : <EmptyState text={enabled ? m('empty') : t('empty')}/>)}
      {rows.map(row=>{
        const stats = summarizeTasks(row.progress);
        return <Link key={row.id} href={campaignHref(back,{focus:row.id})}
          className="grid min-w-0 items-center gap-3 p-4 text-sm hover:bg-card-soft @3xl:grid-cols-5">
          <div className="flex min-w-0 items-start gap-3 @3xl:col-span-2">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-control bg-selected text-selected-foreground">
              <Megaphone aria-hidden className="size-5"/>
            </span>
            <div className="grid min-w-0 gap-1 wrap-anywhere">
              <strong className="text-link">{row.name}</strong>
              <span>{t(row.goal)} · {mode(row.source)}</span>
              <span className="text-xs text-muted-foreground">{row.team.length ? row.team.map(v.owner).join(', ') : t('unassigned')}</span>
            </div>
          </div>
          <div className="grid min-w-0 gap-1 @3xl:col-span-2">
            <span>{t('due')} · {d.dateTime(row.due)}</span>
            {row.status === 'draft' ? <span className="text-sm text-muted-foreground">
              {extra('ready')} · {row.included} / {row.volume}{row.daily && ' · ' + m('daily')}
            </span> : <>
              <span className="flex flex-wrap gap-x-3 text-xs">
                <span>{t('done')} · {stats.done} / {stats.total}</span>
                {stats.late>0 && <strong className="text-destructive-on-bg">{m('late')} · {stats.late}</strong>}
                {stats.cancelled>0 && <span>{m('cancelledTasks')} · {stats.cancelled}</span>}
              </span>
              {stats.total>0 && <progress className="h-1.5 w-full accent-primary" value={stats.done} max={stats.total} aria-label={t('done')+' · '+row.name}/>}
            </>}
          </div>
          <div className="flex min-w-0 items-center justify-between gap-2 @3xl:justify-end">
            <StatusLabel tone={campaignTone(row.status)} className="whitespace-normal">{extra(row.status)}</StatusLabel>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-link"/>
          </div>
        </Link>;
      })}
    </Card>
    {(offset>0 || offset+50<visible) && <div className="flex justify-between gap-4">
      {offset>0 && <TextLink href={campaignHref(origin,{page:String(offset-50)})}>{t('previous')}</TextLink>}
      {offset+50<visible && <TextLink href={campaignHref(origin,{page:String(offset+50)})}>{t('next')}</TextLink>}
    </div>}
  </>;
}
