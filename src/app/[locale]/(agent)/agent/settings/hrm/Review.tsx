import { CalendarDays, ChartColumn, ChevronLeft, ChevronRight, CircleMinus, Clock3, History, Minus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { formatDate, formatDateRange, formatDateTime, formatMonth, formatNumber, formatWeekday } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import type { previewHrmKpi } from '@/modules/hdt/api';
import type { HrmStaffRow, hrmWeek } from '@/modules/hdu/api';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { type Criteria, hrmHref, type weekOf } from './directory';
import { Identity } from './People';

type ListProps = { rows: HrmStaffRow[]; locale: Locale };
type WeekProps = ListProps & {
  criteria: Criteria;
  days: ReturnType<typeof weekOf>;
  workdays: Awaited<ReturnType<typeof hrmWeek>>;
};

export async function Schedule({ criteria, days, workdays, rows, locale }: WeekProps) {
  const t = await getTranslations('agent.settings.hrm.ui');
  const current = criteria.week;
  const byDay = new Map(workdays.map((d) => [d.userId + ':' + d.employeeId + ':' + d.day, d]));
  const updated = workdays.reduce<Date | null>((max, d) => !max || max < d.syncedOn ? d.syncedOn : max, null);
  const hours = (n: number) => t('hours', { h: Math.floor(n / 60), m: n % 60 });
  const controls = (step: number, label: string) => {
    const week = current + step;
    const Icon = step < 0 ? ChevronLeft : ChevronRight;
    if (week < -56 || week > 5) return <Button size="small" variant="secondary" aria-label={label} disabled><Icon aria-hidden className="size-4" /></Button>;
    return <Button size="small" variant="secondary" asChild>
      <Link href={hrmHref({ ...criteria, week })} aria-label={label} title={label}><Icon aria-hidden className="size-4" /></Link>
    </Button>;
  };
  return (
    <>
      <div className="space-y-2 border-b border-border p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <CalendarDays aria-hidden className="size-5 shrink-0 text-label-blue-fg" />
            {formatDateRange(days[0]!.date, days[6]!.date, locale, { timeZone: 'UTC' })}
          </h2>
          <div className="flex flex-wrap gap-1">
            {controls(-1, t('prev'))}
            <Button variant="secondary" size="small" asChild><Link href={hrmHref({ ...criteria, week: 0 })}>{t('today')}</Link></Button>
            {controls(1, t('next'))}
          </div>
        </div>
        <p className="text-secondary-foreground">{t('weekInfo')}</p>
        <p className={updated ? 'text-label-teal-fg' : 'text-label-orange-fg'}>{updated ? t('updated', { at: formatDateTime(updated, locale) }) : t('noDays')}</p>
        {!!rows.length && <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption">
          <span className="flex items-center gap-1 text-label-teal-fg"><Clock3 aria-hidden className="size-4" />{t('work')}</span>
          <span className="flex items-center gap-1 text-secondary-foreground"><CircleMinus aria-hidden className="size-4" />{t('rest')}</span>
          <span className="flex items-center gap-1 text-muted-foreground"><Minus aria-hidden className="size-4" />{t('none')}</span>
        </div>}
      </div>
      <ul className="divide-y divide-border text-sm" aria-label={t('tabs.week')}>
        {rows.map((row) => (
          <li key={row.userId} data-hrm-user={row.userId} className="grid items-center gap-3 p-3 @md:p-4 @4xl:grid-cols-3">
            <div className="min-w-0"><Identity row={row} /><p className="text-caption text-secondary-foreground">{t('employeeId')} {row.employeeId}</p></div>
            <div className="grid min-w-0 grid-cols-7 gap-1 @4xl:col-span-2">
              {days.map(({ date, day, today }, i) => {
                const record = byDay.get(row.userId + ':' + row.employeeId + ':' + day);
                const n = record?.plannedMinutes;
                const status = !record ? t('none') : !record.atWork ? t('rest') : t('work') + (n == null ? '' : ', ' + t('plan') + ' ' + hours(n));
                const title = formatWeekday(date, locale, 'UTC') + ', ' + formatDate(date, locale, 'UTC') + ', ' + status;
                const Icon = !record ? Minus : record.atWork ? Clock3 : CircleMinus;
                return (
                  <div key={day} data-day={day} title={title} aria-current={today ? 'date' : undefined}
                    className={cn('min-w-0 rounded-control bg-card-soft py-1.5 text-center text-caption tabular-nums', today && 'bg-selected ring-1 ring-ring')}>
                    <span className="sr-only">{title}</span>
                    <span className="block" aria-hidden>{t(`dayNames.${i}`)}<span className="block font-semibold @md:ms-1 @md:inline">{date.getUTCDate()}</span></span>
                    <span aria-hidden className={cn('mt-1 flex min-h-5 items-center justify-center text-xs font-medium', record?.atWork ? 'text-label-teal-fg' : 'text-secondary-foreground')}>
                      {record?.atWork && n != null ? Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0') : <Icon className="size-4" />}
                    </span>
                  </div>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

type KpiProps = ListProps & {
  batch: Awaited<ReturnType<typeof previewHrmKpi>>['batch'];
  last?: { createdOn: Date; diff: Record<string, unknown> | null } | undefined;
};

export async function KpiReview({ batch, last, rows, locale }: KpiProps) {
  const t = await getTranslations('agent.settings.hrm.ui');
  const numbers = new Map(batch.rows.map((r) => [r.employeeId, r]));
  const month = last?.diff?.month;
  const count = last?.diff?.staff;
  const report = '/agent/metrics/staff?' + new URLSearchParams({ period: 'custom', from: batch.fromDay, to: batch.toDay });
  return (
    <>
      <div className="space-y-2 border-b border-border p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
            {t('preview')}<span className="font-normal text-secondary-foreground">{formatMonth(new Date(batch.fromDay), locale, 'UTC')}</span>
          </h2>
          <Link href={report} prefetch={false} className="flex items-center gap-2 text-link hover:underline"><ChartColumn aria-hidden className="size-4" />{t('report')}</Link>
        </div>
        <p className="text-secondary-foreground">{t('how')}</p>
        <p className="text-label-orange-fg">{t('limits')}</p>
        {batch.capped && <p className="text-label-orange-fg">{t('cap')}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-card-soft p-3">
          <div>
            <p>{last ? t('last', { at: formatDateTime(last.createdOn, locale) }) : t('never')}</p>
            {typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && typeof count === 'number' &&
              <p className="text-caption">{t('sent', { month: formatMonth(new Date(month + '-01'), locale, 'UTC'), count })}</p>}
          </div>
          <Link href="/agent/settings/audit?action=hrm.kpi_exported&from=1970-01-01" prefetch={false} className="flex items-center gap-2 text-link hover:underline">
            <History aria-hidden className="size-4" />{t('history')}
          </Link>
        </div>
      </div>
      <ul className="divide-y divide-border text-sm" aria-label={t('preview')}>
        {rows.map((row) => {
          const values = row.employeeId !== null ? numbers.get(row.employeeId) : undefined;
          if (!values) return null;
          const metrics = (keys: (keyof typeof values)[]) => (
            <dl className="grid grid-cols-2 gap-2 @md:grid-cols-4">
              {keys.map((key) => {
                const n = values[key];
                return <div key={key} className="flex flex-col justify-between">
                  <dt className="text-caption wrap-anywhere text-secondary-foreground">{t(`metrics.${key}`)}</dt>
                  <dd className="font-semibold tabular-nums">{n === null ? t('none') : formatNumber(n, locale)}</dd>
                </div>;
              })}
            </dl>
          );
          return (
            <li key={row.userId} data-hrm-user={row.userId} className="space-y-2 p-4">
              <div className="grid items-center gap-3 @4xl:grid-cols-3">
                <div className="min-w-0"><Identity row={row} /><p className="text-caption text-secondary-foreground">{t('employeeId')} {values.employeeId}</p></div>
                <div className="@4xl:col-span-2">{metrics(['assigned', 'resolved', 'replies', 'csatAverage'])}</div>
              </div>
              <details>
                <summary className="w-fit cursor-pointer rounded-control font-medium text-link hover:underline">{t('details')}</summary>
                <div className="mt-2 rounded-control bg-card-soft p-3">{metrics(['firstResponseCount', 'firstResponseMedianMinutes', 'firstResponsePercent', 'resolutionPercent', 'csatCount', 'reopened', 'notes'])}</div>
              </details>
            </li>
          );
        })}
      </ul>
    </>
  );
}
