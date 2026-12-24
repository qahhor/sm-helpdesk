import {CheckCheck, FileClock, Files} from 'lucide-react';
import {getFormatter, getTranslations} from 'next-intl/server';
import {Link} from '@/i18n/navigation';
import {cn} from '@/ui/cn';
import {MetricBar} from '../metrics/_view/MetricBar';
import {digestHref, type digestFilters, reviewRate} from './filters';

const scopes = [
  {key:'all', icon:Files, tone:'text-label-blue-fg'},
  {key:'unverified', icon:FileClock, tone:'text-label-purple-fg'},
  {key:'reviewed', icon:CheckCheck, tone:'text-label-teal-fg'},
] as const;

export async function ReviewSummary({filters, totals}: {
  filters: ReturnType<typeof digestFilters>;
  totals: {reviewed:number; unverified:number};
}) {
  const [s, format] = await Promise.all([getTranslations('agent.digests'), getFormatter()]);
  const percent = reviewRate(totals);
  const counts = {...totals, all: totals.reviewed + totals.unverified};
  return (
    <nav aria-label={s('desk.summary')} className="grid min-w-0 grid-cols-2 gap-2 @3xl:grid-cols-4 @3xl:gap-3">
      {scopes.map(({key, icon:Icon, tone}) => {
        const active = key === (filters.status ?? 'all');
        return (
          <Link key={key} prefetch={false} data-scope={key} aria-current={active || undefined}
            href={digestHref({...filters, status:key === 'all' ? undefined : key, after:undefined})}
            className={cn('flex min-w-0 flex-col justify-between gap-2 rounded-card border p-3 hover:border-primary focus-visible:ring-2 focus-visible:ring-ring @4xl:p-4',
              active ? 'border-primary bg-selected text-selected-foreground ring-1 ring-primary' : 'border-border bg-card')}>
            <span className="flex items-start gap-2 text-xs font-medium wrap-anywhere @xs:text-sm">
              <Icon aria-hidden className={cn('mt-0.5 hidden size-4 shrink-0 @sm:block',tone)}/>
              {key === 'all' ? s('desk.all') : s(`statuses.${key}`)}
            </span>
            <span className={cn('text-figure font-semibold tabular-nums',counts[key] ? tone : 'text-muted-foreground')}>
              {format.number(counts[key])}
            </span>
          </Link>
        );
      })}
      <div className="flex min-w-0 flex-col justify-between gap-2 rounded-card border border-border bg-card p-3 @4xl:p-4">
        <span className="text-xs font-medium wrap-anywhere @xs:text-sm">{s('desk.share')}</span>
        {percent === null ? <span className="text-sm text-muted-foreground">{s('desk.none')}</span> :
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-figure font-semibold tabular-nums" data-review-share>
              {format.number(percent / 100, {style:'percent',maximumFractionDigits:1})}
            </span>
            <span className="flex min-w-12 flex-1"><MetricBar percent={percent} tone="teal"/></span>
          </div>}
      </div>
    </nav>
  );
}
