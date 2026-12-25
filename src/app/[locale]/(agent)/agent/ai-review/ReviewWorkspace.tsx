'use client';

import { CheckCheck, ClipboardList, Clock3, RotateCw } from 'lucide-react';
import { createContext, useCallback, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { formatNumber } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { aiPercent } from '@/lib/ai-format';
import type { ReviewCounts, ReviewScope } from '@/modules/hda/api/review';
import { cn } from '@/ui/cn';
import { MetricBar } from '../metrics/_view/MetricBar';
import { type Selection, type ReviewResult, reviewTotals, moveReview, reviewHref } from './desk';

type Change = { previous: ReviewResult | null; result: ReviewResult };
type Report = (id: string, previous: Change['previous'], result: ReviewResult) => void;
export const ReviewUpdates = createContext<Report | null>(null);

const groups = [
  {key:'open', icon:Clock3, tone:'text-label-orange-fg'},
  {key:'reviewed', icon:CheckCheck, tone:'text-label-teal-fg'},
  {key:'all', icon:ClipboardList, tone:'text-label-blue-fg'},
] as const;
const outcomes = [
  {key:'solution_fixed', tone:'teal'},
  {key:'threshold_raised', tone:'purple'},
  {key:'no_change', tone:'muted'},
] as const;

export function ReviewWorkspace({children, initial, selection, locale, labels}: {
  children: ReactNode;
  initial: ReviewCounts;
  selection: Selection;
  locale: string;
  labels: Record<ReviewScope | 'progress' | 'outcomes' | 'refresh' | 'changed' | 'none' | 'scope',string>;
}) {
  // В списке остаётся строка, с которой работают. Повторная правка заменяет её предыдущий вклад.
  const [changes,setChanges] = useState<Record<string,Change>>({});
  const report = useCallback<Report>((id,previous,result) => {
    setChanges(last => last[id]?.result === result ? last : {...last,[id]:{previous,result}});
  },[]);
  const router = useRouter();
  const updates = Object.values(changes);
  const totals = reviewTotals(updates.reduce((acc,c) => moveReview(acc,c.previous,c.result),initial));
  const num = (n: number) => formatNumber(n, locale as Locale);
  return (
    <ReviewUpdates.Provider value={report}>
      <div className="grid min-w-0 gap-3">
        <div role="group" aria-label={labels.scope} className="grid min-w-0 grid-cols-2 gap-2 @3xl:grid-cols-4 @3xl:gap-3">
          {groups.map(({key,icon:Icon,tone}) => {
            const active = selection.scope === key;
            return (
              <Link key={key} prefetch={false} href={reviewHref(selection,{scope:key})}
                data-review-scope={key} aria-current={active || undefined}
                className={cn('flex min-w-0 flex-col justify-between gap-2 rounded-card border p-3 hover:border-primary focus-visible:ring-2 focus-visible:ring-ring @4xl:p-4',
                  active ? 'border-primary bg-selected text-selected-foreground ring-1 ring-primary' : 'border-border bg-card')}>
                <span className="flex items-start gap-2 text-xs font-medium wrap-anywhere @xs:text-sm">
                  <Icon aria-hidden className={cn('mt-0.5 hidden size-4 shrink-0 @sm:block',tone)}/>{labels[key]}
                </span>
                <span data-review-count={key} className={cn('text-figure font-semibold tabular-nums',totals[key] ? tone : 'text-muted-foreground')}>
                  {num(totals[key])}
                </span>
              </Link>
            );
          })}
          <div className="flex min-w-0 flex-col justify-between gap-2 rounded-card border border-border bg-card p-3 @4xl:p-4">
            <span className="text-xs font-medium wrap-anywhere @xs:text-sm">{labels.progress}</span>
            {totals.percent === null ? <span className="text-sm text-muted-foreground">{labels.none}</span> :
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-figure font-semibold tabular-nums">{aiPercent(totals.percent/100,locale)}</span>
                <span className="flex min-w-12 flex-1"><MetricBar percent={totals.percent} tone="teal"/></span>
              </div>}
          </div>
        </div>
        {totals.reviewed > 0 && (
          <div role="group" aria-label={labels.outcomes}
            className="grid min-w-0 items-center gap-1 rounded-card border border-border bg-card p-2 @2xl:grid-cols-3 @4xl:flex @4xl:gap-4">
            <span className="px-2 text-sm font-semibold @2xl:col-span-full">{labels.outcomes}</span>
            {outcomes.map(({key,tone}) => (
              <Link key={key} prefetch={false} href={reviewHref(selection,{scope:key})} data-review-scope={key}
                aria-current={selection.scope === key || undefined}
                className="flex min-w-0 flex-1 flex-col justify-between gap-1.5 self-stretch rounded-control p-2 text-xs hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring aria-current:bg-selected aria-current:ring-1 aria-current:ring-primary @4xl:text-sm">
                <span className="flex items-center justify-between gap-1 wrap-anywhere">
                  {labels[key]} <span className="font-semibold tabular-nums">{num(totals[key])}</span>
                </span>
                <MetricBar percent={totals[key]*100/totals.reviewed} tone={tone}/>
              </Link>
            ))}
          </div>
        )}
        {updates.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-secondary-foreground">{labels.changed}</span>
          <button type="button" onClick={() => router.refresh()}
            className="inline-flex min-h-control-small items-center gap-1.5 rounded-control px-2 text-link hover:underline">
            <RotateCw className="size-4" aria-hidden/>{labels.refresh}
          </button>
        </div>}
      </div>
      {children}
    </ReviewUpdates.Provider>
  );
}
