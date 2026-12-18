import { ArrowDownRight, Clock3, Hourglass, MessageCircle, UserRoundMinus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { isHdtError, METRICS_ROW_CAP } from '@/modules/hdt/api';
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
import { Explain, Stat } from './parts';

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
  const { t, format, locale, d, share, duration, quietMinutes, none, number } = await metricsText();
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
  const scope = active ?? scores[metric];
  const pending = active?.pending ?? ratings.pending;
  const pendingOnly = metric === 'rating' && data.pending && !live;
  const label = (key: typeof metric) => t(`metrics.overview.${labels[key]}`);
  const date = (value: Date | null) => value ? d.dateTime(value, timeZone) : none;
  return (
    <>
      <PeriodBlock compact view={view} invalid={invalid} query={query} />
      <section aria-labelledby="metrics-overview" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
          <h2 className="text-base font-semibold" id="metrics-overview">{t('metrics.review.title')}</h2>
          {previous ? <span data-review-previous>{t('metrics.review.previous', {
            range: d.range(previous.from, new Date(+previous.to - 1), { timeZone }),
          })}</span> : <span className="text-muted-foreground">{t('metrics.review.partial')}</span>}
          <Link data-review-compare className={action} prefetch={false}
            href={href({ period: 'custom', from: recent.fromDay, to: recent.toDay }, 'metrics-overview')}>
            {t('metrics.review.compare')}
          </Link>
        </div>
        {view.capped && <Alert tone="info">{t('metrics.capped', { count: METRICS_ROW_CAP })}</Alert>}
        {empty ? <Card><EmptyState title={t('metrics.empty.title')} text={t('metrics.empty.text')} /></Card> : (
          <dl className="grid grid-cols-1 gap-2 tablet:grid-cols-3 laptop:gap-3">
            {reviewMetrics.map((key) => {
              const value = scores[key];
              const delta = data.prior && percentageChange(value, data.prior[key]);
              const chosen = !live && key === metric;
              return <div key={key} data-stat={key} className={cn('relative flex min-w-0 flex-col gap-1 rounded-card border p-3 hover:border-primary laptop:p-4',
                chosen ? 'border-primary bg-selected' : 'border-border bg-card')}>
                <dt className="flex items-start justify-between gap-1 text-sm font-medium">
                  <Link className="after:absolute after:inset-0" aria-current={chosen || undefined} prefetch={false} href={href({ metric: key }, 'review-groups')}>{label(key)}</Link>
                  <ArrowDownRight aria-hidden="true" className="size-4 shrink-0 text-link" />
                </dt>
                <dd className={cn('tabular-nums', value.total ? 'text-figure font-bold' : 'text-secondary-foreground')}>{share(value.percent)}</dd>
                <dd className="flex flex-wrap items-center justify-between gap-1 text-sm tabular-nums">
                  <span>{t('metrics.overview.slaOf', { ok: value.ok, total: value.total })}</span>
                  {previous && <span className={delta !== null && delta < 0 ? 'font-semibold text-destructive' : 'text-secondary-foreground'}>
                    {delta === null ? t('metrics.review.base') : t('metrics.review.delta', { value: format.number(delta, { signDisplay: 'exceptZero' }) })}
                  </span>}
                </dd>
                {previous && data.prior && <dd className="text-xs text-muted-foreground">
                  {t('metrics.review.previousCount', { count: t('metrics.overview.slaOf', data.prior[key]) })}
                </dd>}
                <dd aria-hidden="true" className="mt-auto pt-2">
                  <svg viewBox="0 0 100 2" preserveAspectRatio="none" className="h-1.5 w-full rounded-control">
                    <rect width="100" height="2" className="fill-border" />
                    <rect width={value.percent ?? 0} height="2" className={chosen ? 'fill-primary' : 'fill-secondary-foreground'} />
                  </svg>
                </dd>
              </div>;
            })}
            <Stat id="created" label={t('metrics.overview.created')} value={format.number(o.created)} />
            <Stat id="finished" label={t('metrics.overview.finished')} value={format.number(o.finished)} />
            <Stat id="first-response-time" label={t('metrics.overview.firstResponseTime')} value={duration(o.firstResponseTime.medianMinutes)} quiet={quietMinutes(o.firstResponseTime.medianMinutes)}>
              {t('metrics.overview.median')} · {t('metrics.overview.basedOn', { count: o.firstResponseTime.count })}
            </Stat>
          </dl>
        )}
        {!empty && <Explain label={t('metrics.explain')}>{t('metrics.overview.finishedHint')}. {t('metrics.overview.slaHint')} {t('metrics.overview.timeHint')}</Explain>}
      </section>
      {view.line === 'support' && <RepeatPanel staff={staff} query={query} periodQuery={range.toString()} zone={timeZone} />}
      <section className={panel} data-review-live>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{t('metrics.review.live')}</h2>
          <span className="text-sm text-secondary-foreground">{date(data.now)} · {timeZone}</span>
        </div>
        <div className="grid grid-cols-2 gap-2 laptop:grid-cols-4">
          {liveKeys.map((key) => {
            const Icon = icons[key];
            return <Link key={key} prefetch={false} className={cn('flex flex-col gap-1 rounded-control border border-border p-3 hover:border-primary', key === live && selected)}
            aria-current={key === live || undefined} href={href({ live: key })}>
            <span className="flex items-center gap-2 text-sm"><Icon className="size-4 shrink-0 text-link" aria-hidden="true" />{t(`metrics.review.${key}`)}</span>
            <strong className={cn('mt-auto text-figure tabular-nums', key === 'breached' && data.current[key] > 0 && 'text-destructive')}>{format.number(data.current[key])}</strong>
          </Link>;
          })}
        </div>
        <p className="text-sm text-muted-foreground">{t('metrics.review.liveNote')}</p>
      </section>
      {!empty && <FlowChart flow={data.flow} unit={data.unit} />}
      <div className="grid min-w-0 items-start gap-4 laptop:grid-cols-2">
        <section className={cn(panel, 'scroll-mt-20')} id="review-groups">
          <h2 className="font-semibold">{label(metric)}</h2>
          <div className="flex flex-wrap gap-1 text-sm">
            {reviewGroups.map((key) => <Link key={key} prefetch={false} href={href({ by: key }, 'review-groups')} aria-current={key === by || undefined}
              className={cn(action, 'rounded-control px-2', by === key && selected)}>{t(`metrics.review.${key}`)}</Link>)}
          </div>
          {metric === 'rating' && <p className="text-sm text-secondary-foreground">
            {t('metrics.overview.csatAverage')} · {number(o.csat.average, 2)}<br />
            {[ratings.one, ratings.two, ratings.three, ratings.four, ratings.five].map((n, i) => `${i + 1}★ ${format.number(n)}`).join(' · ')}
          </p>}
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
                  <strong className="wrap-anywhere">{name(r)}</strong>
                  <span className="tabular-nums">{t('metrics.review.outOf', { bad, total: r.total })} · {share(rate)}</span>
                </span>
                <svg aria-hidden="true" className="h-2 w-full rounded-control" viewBox="0 0 100 2" preserveAspectRatio="none">
                  <rect width="100" height="2" className="fill-border" />
                  <rect width={rate ?? 0} height="2" className="fill-warning" />
                </svg>
              </Link>;
            })}
            {!data.groups.length && <p className="text-sm text-muted-foreground">{none}</p>}
          </div>
        </section>
        <section id="review-details" className={cn(panel, 'scroll-mt-20')}>
          <h2 className="font-semibold">{live ? t(`metrics.review.${live}`) : t(metric === 'rating' ? 'metrics.review.low' : 'metrics.review.issues')}
            {' · '}{format.number(live ? data.current[live] : pendingOnly ? pending : scope.total - scope.ok)}</h2>
          {!live && <p className="text-sm text-secondary-foreground">{label(metric)} · {active ? name(active) : t('metrics.review.all')}</p>}
          {!live && metric === 'rating' && <div className="flex flex-wrap items-center gap-3 text-sm">
            <Link className={action} href={href({ group, pending: pendingOnly ? undefined : 'on' })}>
              {pendingOnly ? t('metrics.review.low') : t('metrics.review.unreviewed', { count: pending })}
            </Link>
            <Link className={action} href={`/agent/metrics/lines?${range}#low-ratings`}>{t('metrics.low.title')}</Link>
          </div>}
          {!data.details.length && <p className="text-sm text-muted-foreground">{t('metrics.review.clear')}</p>}
          <div className="flex max-h-96 flex-col gap-3 overflow-y-auto pe-2">
          {data.details.map((r) => {
            const late = r.due && +new Date(r.actual ?? data.now) - +r.due;
            return <article key={r.number} className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <TicketRef number={r.number} /><span>{r.owner ?? t('metrics.review.unassigned')}</span>
              </div>
              <p className="wrap-anywhere">{r.module ?? t('metrics.breakdown.noModule')} · {t(`metrics.channels.names.${r.channel}`)} · {r.priority.toUpperCase()}</p>
              {live || metric !== 'rating' ? <div className="text-secondary-foreground">
                <p>{t('metrics.review.due')} · {date(r.due)}</p>
                {!live && <p>{t('metrics.review.actual')} · {date(r.actual)}</p>}
                {!live && late !== null && late > 0 && <p>{t('metrics.review.late')} · {duration(late / 60_000)}</p>}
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
    </>
  );
}
