import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { canExportStaffKpi, canSeeStaffKpi, getStaffKpi, METRICS_ROW_CAP, type StaffKpiItem, STAFF_KPI_REPORT } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { RowsLimit } from '@/ui/components/RowsLimit';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { cell, Explain, head, numeric } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';

export const generateMetadata = localizedTitle('agent.metrics.nav.staff');

// "Показатели", подраздел "Сотрудники" (план INT1, шаг INT1-1, решение 0431): решено, первый ответ, сроки, оценки,
// открытые заново, ответы и заметки по каждому сотруднику за период. Сотрудник линии видит себя, руководитель линии
// свою линию, Customer Care и администратор всех; продукту подраздел не показывается (404). Без рейтинга: строки по
// имени. Меньше пяти случаев доля и медиана не показываются ("мало данных").

export default async function MetricsStaffPage({ searchParams }: PageProps<'/[locale]/agent/metrics/staff'>) {
  const staff = await requireStaffActor();
  if (!canSeeStaffKpi(staff)) notFound();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="staff" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <StaffContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

async function StaffContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const { view, invalid, input, periodQuery } = await loadMetricsView(staff, query);
  const { t, format, locale, share, duration, number } = await metricsText();
  const kpi = await getStaffKpi(staff, input);
  const low = t('metrics.staff.lowSample');
  // Значения нет, а случаи есть: выборка меньше порога. Случаев нет: "нет данных".
  const sampled = (text: string, value: number | null, count: number) => (value === null && count > 0 ? low : text);
  const roleName = (role: string | null) => (role && t.has(`settings.staff.roles.${role}`) ? t(`settings.staff.roles.${role}`) : t('metrics.staff.formerStaff'));
  // Рабочие дни по графику Verifix (план INT1-6, решение 0436): колонка, только когда сверка что-то записала.
  const showWorkdays = kpi.items.some((item) => item.workdays !== null);
  const row = (item: StaffKpiItem) => (
    <tr key={item.userId} className="border-b border-border last:border-b-0" data-staff-kpi={item.userId}>
      <th scope="row" className={`${cell} text-start font-medium`}>
        {item.name ?? t('metrics.breaches.unknownStaff')}
        {kpi.scope === 'all' && <span className="block text-xs font-normal text-muted-foreground">{roleName(item.role)}</span>}
      </th>
      {showWorkdays && <td className={numeric}>{item.workdays ? format.number(item.workdays.days) : t('metrics.none')}</td>}
      <td className={numeric}>{format.number(item.assigned)}</td>
      <td className={numeric}>{format.number(item.resolved)}</td>
      <td className={numeric}>{format.number(item.firstResponse.count)}</td>
      <td className={numeric}>{sampled(duration(item.firstResponse.medianMinutes), item.firstResponse.medianMinutes, item.firstResponse.count)}</td>
      <td className={numeric}>{sampled(share(item.firstResponseSla.percent), item.firstResponseSla.percent, item.firstResponseSla.total)}</td>
      <td className={numeric}>{sampled(share(item.resolutionSla.percent), item.resolutionSla.percent, item.resolutionSla.total)}</td>
      <td className={numeric}>{format.number(item.csat.count)}</td>
      <td className={numeric}>{sampled(number(item.csat.average, 2), item.csat.average, item.csat.count)}</td>
      <td className={numeric}>
        {format.number(item.reopened.count)}
        {item.reopened.percent !== null && <span className="block text-xs text-muted-foreground">{share(item.reopened.percent)}</span>}
      </td>
      <td className={numeric}>{format.number(item.replies)}</td>
      <td className={numeric}>{format.number(item.notes)}</td>
    </tr>
  );
  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} />
      <section className="flex flex-col gap-3 rounded-card border border-border bg-card p-4">
        <h2 className="font-semibold">{t('metrics.review.handoff')}</h2>
        <p className="text-sm text-secondary-foreground">{t('metrics.review.handoffNote')}</p>
        {!kpi.items.some((r) => r.handoff.count) && <p className="text-sm">{t('metrics.none')}</p>}
        <div className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-3">
          {kpi.items.filter((r) => r.handoff.count).map((r) => <div key={r.userId} className="flex flex-col gap-1 border-t border-border pt-2 text-sm">
            <strong>{r.name ?? t('metrics.breaches.unknownStaff')}</strong>
            <span>{t('metrics.overview.median')} · {sampled(duration(r.handoff.medianMinutes), r.handoff.medianMinutes, r.handoff.count)}</span>
            <span className="text-muted-foreground">{t('metrics.overview.basedOn', { count: r.handoff.count })}</span>
          </div>)}
        </div>
      </section>
      {kpi.capped && <Alert tone="info">{t('metrics.capped', { count: METRICS_ROW_CAP })}</Alert>}
      <Card className="overflow-x-auto" role="region" aria-labelledby="metrics-staff-title" data-staff-scope={kpi.scope}>
        <CardHeader>
          <h2 id="metrics-staff-title" className="text-base font-semibold">
            {t(`metrics.staff.title.${kpi.scope}`)}
          </h2>
          <Explain label={t('metrics.explain')}>{t('metrics.staff.hint')}</Explain>
        </CardHeader>
        {kpi.items.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t('metrics.staff.empty')}</p>
          </CardContent>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>{t('metrics.staff.columns.staff')}</th>
                {showWorkdays && (
                  <th scope="col" className={head} title={t('metrics.staff.workdaysHint')}>
                    {t('metrics.staff.columns.workdays')}
                  </th>
                )}
                <th scope="col" className={head}>{t('metrics.staff.columns.assigned')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.resolved')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.firstResponses')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.firstResponseMedian')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.firstResponseSla')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.resolutionSla')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.csatCount')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.csatAverage')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.reopened')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.replies')}</th>
                <th scope="col" className={head}>{t('metrics.staff.columns.notes')}</th>
              </tr>
            </thead>
            <RowsLimit showAll={t('metrics.showAllRows', { count: kpi.items.length })}>{kpi.items.map(row)}</RowsLimit>
          </table>
        )}
      </Card>
      {canExportStaffKpi(staff) && kpi.items.length > 0 && (
        <Card data-block="export">
          <CardContent className="flex flex-wrap items-center gap-2 pt-4">
            {/* Обычная ссылка, а не Link: предзагрузка ссылки не должна запускать выгрузку. */}
            <a href={`/${locale}/agent/metrics/export?report=${STAFF_KPI_REPORT}&${periodQuery}${view.withoutProblems ? '&noProblems=on' : ''}`} download className={buttonVariants({ variant: 'secondary', size: 'small' })} data-export={STAFF_KPI_REPORT}>
              {t('metrics.staff.export')}
            </a>
          </CardContent>
        </Card>
      )}
    </>
  );
}
