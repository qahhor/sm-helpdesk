import { Activity, ChevronRight, Inbox, Users, GitCompareArrows, Star, CircleCheck, ArrowDownRight, Clock3, Hourglass, MessageCircle, UserRoundMinus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { MetricBar } from './MetricBar';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { canSeeStaffKpi, isHdtError, METRICS_ROW_CAP } from '@/modules/hdt/api';
import {
  liveKeys, percentageChange, reviewGroups, reviewMetrics, serviceReview,
} from '@/modules/hdt/api/service-review';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { TicketRef } from '@/ui/components/TicketRef';
import { FlowChart } from './FlowChart';
import { RepeatPanel } from './RepeatPanel';
import { type loadMetricsView, metricsText, type MetricsQuery } from './load';
import { PeriodBlock } from './MetricsShell';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Explain } from './parts';

const icons = { unassigned: UserRoundMinus, waiting: MessageCircle, soon: Hourglass, breached: Clock3 };
const panel = 'flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-4';
const action = 'inline-flex min-h-control items-center font-medium text-link hover:underline';
const selected = 'bg-selected text-selected-foreground';
const labels = { response: 'firstResponseSla', resolution: 'resolutionSla', rating: 'csatHigh' } as const;

export async function ServiceReview({ staff, loaded, query }: {
  staff: StaffContext; loaded: Awaited<ReturnType<typeof loadMetricsView>>; query: MetricsQuery;
}) {
  const { view, input, empty } = loaded;
  const { overview: o, timeZone } = view;
  const { t, format, locale, d, share, duration, none, number } = await metricsText();
  const base = { ...input, locale };
  const review = await serviceReview(staff, { ...base, metric: firstParam(query.metric), group: firstParam(query.group), pending: firstParam(query.pending),
    by: firstParam(query.by), page: firstParam(query.page), live: firstParam(query.live) }).catch((error) => {
    if (!isHdtError(error) || error.code !== 'invalid_input') throw error;
    return null;
  });
  const invalid = loaded.invalid || !review;
  const data = review ?? await serviceReview(staff, base);
  const { metric, by, group, page, live, previous, recent, ratings } = data;
  const range = new URLSearchParams(loaded.periodQuery);
  range.set('line', view.line);
  if (view.withoutProblems) range.set('noProblems', 'on');
  const href = (extra: Record<string, string | undefined>, anchor = 'review-details') => {
    const params = new URLSearchParams(range);
    for (const [key, value] of Object.entries({ metric, by, ...extra })) if (value) params.set(key, value);
    return `/agent/metrics?${params}#${anchor}`;
  };
  const scores = { response: o.firstResponse, resolution: o.resolution,
    rating: { ok: ratings.high, total: ratings.total, percent: o.csat.highPercent } };
  const name = (r: typeof data.groups[number]) => by === 'module'
    ? r.module ?? t('metrics.breakdown.noModule')
    : by === 'channel' ? t(`metrics.channels.names.${r.key}`) : r.key.toUpperCase();
  const active = data.groups.find((r) => r.key === group);
  const scope = active ?? (group ? {ok:0,total:0} : scores[metric]);
  const pending = active?.pending ?? (group ? 0 : ratings.pending);
  const pendingOnly = metric === 'rating' && data.pending && !live;
  const label = (key: typeof metric) => t(`metrics.overview.${labels[key]}`);
  const date = (value: Date | null) => value ? d.dateTime(value, timeZone) : none;
  const text = (key:string)=>t('metricDesk.'+key);
  const delta = (key:typeof metric) => data.prior && percentageChange(scores[key],data.prior[key]);
  const queueCount = live ? data.current[live] : null;
  const summary = [
    { key:'created', value:format.number(o.created), Icon:Inbox, tone:'text-label-blue-fg' },
    { key:'finished', value:format.number(o.finished), Icon:CircleCheck, tone:'text-label-teal-fg' },
  ];
  const timings = [
    { key:'firstResponseTime', value:o.firstResponseTime },
    { key:'resolutionTime', value:o.resolutionTime },
  ];
  return (
    <div className="@container grid min-w-0 gap-4">
      <section data-review-live className="grid min-w-0 gap-2" aria-labelledby="metrics-queues">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold" id="metrics-queues">
            <Activity aria-hidden className="size-4 text-label-teal-fg"/>{text('queues')}
          </h2>
          <span className="text-xs text-muted-foreground">{date(data.now)} · {timeZone}</span>
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-2 @2xl:grid-cols-4">
          {liveKeys.map(key=>{
            const Icon=icons[key];
            const count=data.current[key];
            const tone = !count ? 'text-muted-foreground' : key==='breached' ? 'text-destructive-on-bg' :
              key==='soon' ? 'text-label-orange-fg' : 'text-label-blue-fg';
            return <Link key={key} href={href({live:key})} prefetch={false} aria-current={live===key || undefined}
              className={cn('grid min-w-0 content-between gap-2 rounded-card border px-3 py-2 hover:border-primary focus-visible:ring-2 focus-visible:ring-ring',
                live===key ? 'border-primary bg-selected' : 'border-border bg-card')}>
              <span className="flex items-start gap-2 text-sm font-medium wrap-anywhere">
                <Icon aria-hidden className={cn('mt-0.5 hidden size-4 shrink-0 @xs:block',tone)}/>{t(`metrics.review.${key}`)}
              </span>
              <span className="flex items-center justify-between gap-2">
                <strong className={cn('text-page-title tabular-nums',tone)}>{format.number(count)}</strong>
                <ChevronRight aria-hidden className="size-4 text-muted-foreground"/>
              </span>
            </Link>;
          })}
        </div>
        <p className="text-xs text-muted-foreground">{text('scope')}</p>
      </section>
      <PeriodBlock compact view={view} invalid={invalid} query={query} />
      <section aria-labelledby="metrics-overview" className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h2 className="text-base font-semibold" id="metrics-overview">{t('metrics.review.title')}</h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {previous ? <span data-review-previous>{t('metrics.review.previous', {
              range:d.range(previous.from,new Date(+previous.to-1),{timeZone}),
            })}</span> : <span className="text-muted-foreground">{t('metrics.review.partial')}</span>}
            <Link data-review-compare prefetch={false}
              className="inline-flex min-h-control-small items-center gap-1.5 rounded-control border border-input bg-card px-2 font-medium text-link hover:bg-selected"
              href={href({period:'custom',from:recent.fromDay,to:recent.toDay},'metrics-overview')}>
              <GitCompareArrows aria-hidden className="size-4"/>{t('metrics.review.compare')}
            </Link>
          </div>
        </div>
        {view.capped && <Alert tone="info">{t('metrics.capped',{count:METRICS_ROW_CAP})}</Alert>}
        {empty ? <Card><EmptyState title={t('metrics.empty.title')} text={t('metrics.empty.text')}/></Card> : <>
          <dl className="grid min-w-0 gap-2 @xl:grid-cols-3 @3xl:gap-3">
            {reviewMetrics.map(key=>{
              const value = scores[key], change = delta(key);
              const chosen = !live && key===metric;
              const Icon = key==='rating'?Star:key==='response'?MessageCircle:CircleCheck;
              const tone = key==='response'?'text-label-blue-fg':key==='resolution'?'text-label-teal-fg':'text-label-purple-fg';
              return <div key={key} data-stat={key} className={cn('relative flex min-w-0 flex-col gap-2 rounded-card border bg-card p-3 hover:border-primary focus-within:ring-2 focus-within:ring-ring @3xl:p-4',
                chosen ? 'border-primary ring-1 ring-primary' : 'border-border')}>
                <dt className="flex items-start justify-between gap-2 text-sm font-medium">
                  <Link className="flex items-start gap-2 after:absolute after:inset-0" aria-current={chosen||undefined} prefetch={false} href={href({metric:key},'review-groups')}>
                    <Icon className={cn('mt-0.5 size-4 shrink-0',tone)} aria-hidden/>{label(key)}
                  </Link>
                  <ArrowDownRight aria-hidden className="size-4 shrink-0 text-link"/>
                </dt>
                <dd className="mt-auto flex flex-wrap items-baseline justify-between gap-1 tabular-nums">
                  <strong className={value.total?'text-figure':'text-sm font-medium text-muted-foreground'}>{share(value.percent)}</strong>
                  {value.total>0 && <span className="text-sm text-secondary-foreground">{t('metrics.overview.slaOf',{ok:value.ok,total:value.total})}</span>}
                </dd>
                {data.prior && <dd className="flex flex-wrap items-center justify-between gap-1 text-xs tabular-nums">
                  <span className="text-muted-foreground">{t('metrics.review.previousCount',{count:t('metrics.overview.slaOf',data.prior[key])})}</span>
                  <span className={cn('font-semibold',change && change<0?'text-destructive-on-bg':change && change>0?'text-label-green-fg':'text-secondary-foreground')}>
                    {change===null?t('metrics.review.base'):t('metrics.review.delta',{value:format.number(change,{signDisplay:'exceptZero'})})}
                  </span>
                </dd>}
                <dd aria-hidden><MetricBar percent={value.percent??0} tone={key==='response'?'primary':key==='resolution'?'teal':'purple'}/></dd>
              </div>;
            })}
          </dl>
          <dl className="grid min-w-0 grid-cols-2 gap-3 rounded-card border border-border bg-card p-3 tabular-nums @2xl:grid-cols-4 @3xl:p-4">
            {summary.map(({key,value,Icon,tone})=>
              <div key={key} data-stat={key} className="grid min-w-0 content-between gap-1">
                <dt className="text-sm text-secondary-foreground">{t('metrics.overview.'+key)}</dt>
                <dd className="flex items-center gap-2 text-page-title font-semibold"><Icon aria-hidden className={cn('size-4',tone)}/>{value}</dd>
              </div>)}
            {timings.map(({key,value})=>
              <div key={key} data-stat={key==='firstResponseTime'?'first-response-time':'resolution-time'} className="grid min-w-0 gap-1">
                <dt className="text-sm text-secondary-foreground">{t('metrics.overview.'+key)}</dt>
                <dd className="font-semibold">{duration(value.medianMinutes)} <span className="text-xs font-normal text-muted-foreground">· {t('metrics.overview.median')}</span></dd>
                <dd className="text-xs text-secondary-foreground">{t('metrics.overview.average')} · {duration(value.averageMinutes)} · {t('metrics.overview.basedOn',{count:value.count})}</dd>
              </div>)}
          </dl>
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-sm">
            <Explain label={t('metrics.explain')}>{t('metrics.overview.finishedHint')}. {t('metrics.overview.slaHint')} {t('metrics.overview.timeHint')}</Explain>
            <div className="flex flex-wrap items-center gap-3">
              {canSeeStaffKpi(staff) && <Link className="inline-flex items-center gap-1.5 font-medium text-link hover:underline" prefetch={false} href={'/agent/metrics/staff?'+range}>
                <Users aria-hidden className="size-4"/>{text('team')}
              </Link>}
              <a href="#review-groups" className="inline-flex items-center gap-1 font-medium text-link hover:underline">{text('details')}<ArrowDownRight className="size-4" aria-hidden/></a>
            </div>
          </div>
        </>}
      </section>
      {!empty && <FlowChart flow={data.flow} unit={data.unit}/>}
      <div className="grid min-w-0 items-start gap-4 @2xl:grid-cols-2">
        <section className={cn(panel, 'scroll-mt-20')} id="review-groups">
          <h2 className="font-semibold">{label(metric)}</h2>
          <p className="text-xs text-muted-foreground">{text(metric==='rating'?'poor':'outliers')}</p>
          <div role="group" aria-label={text('groupBy')} className="flex flex-wrap gap-1 text-sm">
            {reviewGroups.map((key) => <Link key={key} prefetch={false} href={href({ by: key }, 'review-groups')} aria-current={key === by || undefined}
              className={cn(action, 'rounded-control px-2', by === key && selected)}>{t(`metrics.review.${key}`)}</Link>)}
          </div>
          {metric === 'rating' && <div className="grid gap-1.5 rounded-control bg-card-soft p-3 text-xs tabular-nums">
            <strong>{t('metrics.overview.csatAverage')} · {number(o.csat.average, 2)}</strong>
            {[ratings.five,ratings.four,ratings.three,ratings.two,ratings.one].map((count,i)=>
              <div key={i} className="flex items-center gap-2">
                <span className="inline-flex w-8 items-center gap-1">{5-i}<Star className="size-3" aria-hidden/></span>
                <MetricBar tone={i<2?'teal':'warning'} percent={ratings.total?count*100/ratings.total:0}/>
                <span className="min-w-8 text-end">{format.number(count)}</span>
              </div>)}
          </div>}
          <div className="flex items-center justify-between gap-2 text-sm">
            <Link prefetch={false} href={href({})} className={action}>{t('metrics.review.all')}</Link>
            <span>{t('metrics.review.deviations')} · {format.number(scores[metric].total - scores[metric].ok)}</span>
          </div>
          <div className="max-h-96 overflow-auto">
            {data.groups.map((r) => {
              const bad = r.total - r.ok;
              const rate = r.total ? bad / r.total * 100 : null;
              return <Link key={r.key} prefetch={false} aria-current={!live && group === r.key || undefined}
                className={cn('flex flex-col gap-2 rounded-control p-2 text-sm hover:bg-selected', !live && group === r.key && selected)} href={href({ group: r.key })}>
                <span className="flex flex-wrap justify-between gap-1">
                  <strong className="min-w-0 wrap-anywhere">{name(r)}</strong>
                  <span className="tabular-nums">{rate===null ? none : t('metrics.review.outOf',{bad,total:r.total})+' · '+share(rate)}</span>
                </span>
                <MetricBar percent={rate ?? 0} tone="warning" />
              </Link>;
            })}
            {!data.groups.length && <p className="text-sm text-muted-foreground">{none}</p>}
          </div>
        </section>
        <section id="review-details" className={cn(panel, 'scroll-mt-20')}>
          <h2 className="font-semibold">{live ? t(`metrics.review.${live}`) : t(metric === 'rating' ? 'metrics.review.low' : 'metrics.review.issues')}
            {' · '}{format.number(queueCount ?? (pendingOnly ? pending : scope.total - scope.ok))}</h2>
          {live ? <div className="flex flex-wrap items-center gap-2 text-xs">
            <StatusLabel tone={live==='breached'?'danger':'blue'}>{text('status')}</StatusLabel>
            <Link className={action} href={href({})}>{text('details')}</Link>
          </div> : <p className="text-sm text-secondary-foreground">{label(metric)} · {active ? name(active) : group ? text('groupEmpty') : t('metrics.review.all')}</p>}
          {!live && metric === 'rating' && <div className="flex flex-wrap items-center gap-3 text-sm">
            <Link className={action} href={href({ group, pending: pendingOnly ? undefined : 'on' })}>
              {pendingOnly ? t('metrics.review.low') : t('metrics.review.unreviewed', { count: pending })}
            </Link>
            <Link className={action} href={`/agent/metrics/lines?${range}#low-ratings`}>{t('metrics.low.title')}</Link>
          </div>}
          {!data.details.length && <p className="text-sm text-muted-foreground">{live ? text('noCases') : t('metrics.review.clear')}</p>}
          <div className="flex max-h-96 flex-col gap-3 overflow-y-auto pe-2">
          {data.details.map((r) => {
            const late = r.due && (!live || live==='breached') ? +(live ? data.now : r.actual ?? data.now) - +r.due : null;
            return <article key={r.number} className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <div className="inline-flex items-center gap-2">
                  <TicketRef number={r.number} />
                  <StatusLabel tone={r.priority==='p1'?'danger':r.priority==='p2'?'orange':'gray'}>{r.priority.toUpperCase()}</StatusLabel>
                </div>
                <span className="min-w-0 wrap-anywhere">{r.owner ?? t('metrics.review.unassigned')}</span>
              </div>
              <p className="wrap-anywhere">{r.module ?? t('metrics.breakdown.noModule')} · {t(`metrics.channels.names.${r.channel}`)}</p>
              {live || metric !== 'rating' ? <div className="text-secondary-foreground">
                <p>{t('metrics.review.due')} · {date(r.due)}</p>
                {!live && <p>{t('metrics.review.actual')} · {date(r.actual)}</p>}
                {live && r.waitingSince && <p>{text('queueTime')} · {date(r.waitingSince)}</p>}
                {late !== null && late > 0 && <p className="font-medium text-destructive-on-bg">{t('metrics.review.late')} · {duration(late / 60_000)}</p>}
              </div> : <p>{t('metrics.overview.csat')} · {r.score}/5</p>}
            </article>;
          })}
          </div>
          {(page > 1 || data.more) && <div className="flex items-center justify-between gap-3 text-sm">
            {page > 1 && <Link className={action} prefetch={false} href={href({ group, live, pending: pendingOnly ? 'on' : undefined, page: String(page - 1) })}>{t('metrics.review.back')}</Link>}
            <span>{format.number(page)}</span>
            {data.more && <Link className={action} prefetch={false} href={href({ group, live, pending: pendingOnly ? 'on' : undefined, page: String(page + 1) })}>{t('metrics.review.next')}</Link>}
          </div>}
        </section>
      </div>
      {view.line === 'support' && <RepeatPanel staff={staff} query={query} periodQuery={range.toString()} zone={timeZone} />}
      <a href="#metrics-queues" className={action}>{text('top')}</a>
    </div>
  );
}
