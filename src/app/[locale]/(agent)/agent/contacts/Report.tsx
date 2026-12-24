import { CalendarDays, ClipboardCheck, Handshake, PhoneOutgoing, RotateCcw, Star } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import type { StaffContext } from '@/modules/hdc/api';
import { contactReport } from '@/modules/hdt/api/contact-report';
import { isHdtError } from '@/modules/hdt/api/contacts';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { Choice, type View } from './view';
import { ReportToolbar } from './ExportReport';
import { panels, records, reportRoot, reportPeriods, reportLink, reportParams } from './report-view';
import { Comparison, Meter, Trends } from './ReportCompare';
import { ReportRecords, ReportNotes } from './ReportRecords';

export async function Report({ctx,v,q}: {ctx:StaffContext;v:View;q:(key:string)=>string|undefined}) {
  const {t,d,orgs} = v;
  const [m,stats,labels] = await Promise.all([
    getTranslations('agent.ccReport'),getTranslations('agent.ccStats'),getTranslations('agent.ccExport'),
  ]);
  const periods = reportPeriods(d.now);
  const filters = {from:q('from') ?? periods.month.from, to:q('to') ?? periods.month.to,
    orgId:q('orgId'),ownerId:q('ownerId'),campaignId:q('campaignId')};
  const report = await contactReport(ctx, filters).catch(error=>{
    if (isHdtError(error) && error.code === 'invalid_input') return null;
    if (isHdtError(error) && error.code === 'not_found') notFound();
    throw error;
  });
  const params = reportParams(q);
  params.set('from',filters.from);
  params.set('to',filters.to);
  const team = v.board.staff.map(person=>[person.userId,person.name] as const);
  if (filters.ownerId && !team.some(([id])=>id===filters.ownerId)) team.push([filters.ownerId,v.owner(filters.ownerId)]);
  const choices: [string,string][] = report?.choices.map(c=>[c.id,c.name]) ?? (filters.campaignId ? [[filters.campaignId,m('campaign')]]:[]);
  const panel = panels.find(key=>q('panel')===key) ?? 'team';
  const empty = report && records.every(key=>report[key].length===0);
  const pct = (x:number|null)=> x === null ? stats('none') : x+'%';
  const reset = {href:reportRoot,label:t('reset')};
  const cards = report ? [
    {key:'plan',Icon:ClipboardCheck,tone:'text-label-blue-fg',value:report.totals.plan,
      hint:m('tasks')+' · '+report.totals.onTime+' / '+report.tasks.length,rows:'tasks'},
    {key:'reach',Icon:PhoneOutgoing,tone:'text-label-teal-fg',value:report.totals.reach,
      hint:m('attempts')+' · '+report.totals.reached+' / '+report.calls.length,rows:'calls'},
    {key:'quality',Icon:Star,tone:'text-label-purple-fg',value:report.totals.quality,
      hint:m('graded')+' · '+report.totals.graded+' / '+report.reviews.length,rows:'reviews'},
    {key:'kept',Icon:Handshake,tone:report.operations.overdue ? 'text-label-orange-fg':'text-label-green-fg',value:report.operations.kept,
      hint:m('promises')+' · '+report.operations.fulfilled+' / '+report.operations.promises,rows:'promises'},
  ] as const : [];
  return <>
    <Card className="grid min-w-0 gap-3 p-3 tablet:p-4">
      <ReportToolbar key={params.toString()} valid={!!report} filters={filters} label={m('filters')} apply={m('apply')}
        download={labels('download')} error={labels('failed')} quick={
        <nav aria-label={stats('period')} className="flex flex-wrap items-center gap-1">
          <CalendarDays aria-hidden className="me-1 hidden size-4 text-muted-foreground tablet:block" />
          {Object.entries(periods).map(([key,range])=>
            <Link key={key} href={reportLink(params,range)}
              aria-current={range.from===filters.from && range.to===filters.to ? 'true':undefined}
              className="inline-flex min-h-control-small items-center rounded-control px-1.5 text-xs tablet:px-2 tablet:text-sm font-medium hover:bg-card-soft aria-[current=true]:bg-selected aria-[current=true]:text-selected-foreground">{m(key)}</Link>)}
        </nav>} reset={
          <TextLink href={reportRoot} className="inline-flex items-center gap-1"><RotateCcw aria-hidden className="size-4"/>{t('reset')}</TextLink>
        }>
        <input type="hidden" name="view" value="report"/>
        <input type="hidden" name="panel" value={panel}/>
        {['rows','sort'].map(k=>q(k) ? <input type="hidden" key={k} name={k} value={q(k)}/> : null)}
        {(['from','to'] as const).map(k=>
          <Label key={k} className="grid min-w-0 gap-1">{stats(k)}
            <Input name={k} type="date" defaultValue={filters[k]} required aria-invalid={!report} className="min-w-0"/>
          </Label>)}
        <Choice name="orgId" label={t('org')} choices={orgs} value={filters.orgId} empty={t('all')}/>
        <Choice name="ownerId" label={m('person')} choices={team} value={filters.ownerId} empty={t('all')}/>
        <Choice name="campaignId" label={m('campaign')} choices={choices} value={filters.campaignId} empty={t('all')}/>
        <SubmitButton>{t('filter')}</SubmitButton>
      </ReportToolbar>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <span>{stats('period')}</span>
        {report && <span aria-live="polite" className="min-w-0 font-medium text-foreground wrap-anywhere">
          {[d.date(filters.from)+' - '+d.date(filters.to),v.org(filters.orgId ?? ''),filters.ownerId && v.owner(filters.ownerId),
            report.choices.find(c=>c.id===filters.campaignId)?.name].filter(Boolean).join(' · ')}
        </span>}
        {report && <details className="min-w-0">
          <summary className="cursor-pointer font-medium text-link">{m('how')}</summary>
          <div className="mt-2 grid gap-1 text-sm text-foreground">
            <p>{m('periodNote')}</p><p>{m('who')}</p><p>{m('attribution')}</p>
          </div>
        </details>}
      </div>
    </Card>
    {!report ? <Alert tone="danger">{m('periodError')}</Alert> : empty ?
      <Card><EmptyState kind="no-results" title={m('empty')} text={m('try')} reset={reset}/></Card> :
      <>
        <div className="grid min-w-0 grid-cols-2 gap-2 @3xl:grid-cols-4 tablet:gap-3">
          {cards.map(({key,Icon,tone,value,hint,rows})=>
            <Card key={key} className="min-w-0 hover:border-primary">
              <Link href={reportLink(params,{panel:'records',rows})} className="grid h-full min-w-0 content-between gap-2 p-3 tablet:p-4">
                <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-medium">
                  <span>{m(key)}</span><Icon aria-hidden className={'hidden size-5 @sm:block '+tone}/>
                </div>
                <div className="grid gap-1">
                  <strong className={value === null ? 'text-sm text-muted-foreground':'text-page-title tabular-nums'}>{pct(value)}</strong>
                  <span className="text-xs tabular-nums text-muted-foreground">{value===null && !report[rows].length ? m(rows)+' · 0':hint}</span>
                </div>
                <Meter value={value} tone={tone}/>
              </Link>
            </Card>)}
        </div>
        <Card className="min-w-0 divide-y divide-border">
          <nav aria-label={m('breakdown')} className="flex flex-wrap gap-1 p-2">
            {panels.map(key=><Link key={key} href={reportLink(params,{panel:key,rows:'',sort:''})}
              aria-current={panel===key?'page':undefined}
              className="inline-flex min-h-control items-center gap-2 rounded-control px-3 text-sm font-medium hover:bg-card-soft aria-[current=page]:bg-selected aria-[current=page]:text-selected-foreground">
              {m(key)}{key==='team' && <span className="text-xs">{report.members.length}</span>}
              {key==='campaigns' && <span className="text-xs">{report.byCampaign.length}</span>}
            </Link>)}
          </nav>
          {panel==='records' ? <ReportRecords v={v} report={report} params={params}/> :
            panel==='history' ? <Trends v={v} report={report} params={params}/> :
            <Comparison v={v} report={report} params={params} campaign={panel==='campaigns'}/>}
        </Card>
        <ReportNotes v={v} report={report} params={params}/>
      </>}
  </>;
}
