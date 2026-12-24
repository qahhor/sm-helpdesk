import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { canExportStaffKpi, canSeeStaffKpi, getStaffKpi, METRICS_ROW_CAP, type StaffKpiItem, STAFF_KPI_REPORT } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { StaffTable } from './StaffTable';
import { staffGroups } from '../dashboard';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { Explain } from '../_view/parts';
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
  const field = (v:number) => ({value:format.number(v)});
  const sla = (s:StaffKpiItem['firstResponseSla']) => ({
    value:sampled(share(s.percent),s.percent,s.total),percent:s.percent,
    hint:s.total ? t('metrics.overview.basedOn',{count:s.total}) : undefined,
  });
  const rows = kpi.items.map(item=>({
    id:item.userId,
    name:item.name ?? t('metrics.breaches.unknownStaff'),
    role:kpi.scope==='all' ? roleName(item.role) : '',
    fields:{
      assigned:field(item.assigned), resolved:field(item.resolved),
      firstResponses:field(item.firstResponse.count),
      firstResponseMedian:{value:sampled(duration(item.firstResponse.medianMinutes),item.firstResponse.medianMinutes,item.firstResponse.count)},
      firstResponseSla:sla(item.firstResponseSla),resolutionSla:sla(item.resolutionSla),
      csatCount:field(item.csat.count),
      csatAverage:{value:sampled(number(item.csat.average,2),item.csat.average,item.csat.count)},
      reopened:{...field(item.reopened.count),hint:item.reopened.percent===null?undefined:share(item.reopened.percent)},
      replies:field(item.replies), notes:field(item.notes),
      workdays:{value:item.workdays ? format.number(item.workdays.days) : t('metrics.none')},
    },
  }));
  const labels = Object.fromEntries([
    ...['staff', ...new Set(Object.values(staffGroups).flat())].map(key=>[key,t('metrics.staff.columns.'+key)]),
    ['whole',t('metrics.showAllRows',{count:rows.length})],
    ...['activity','timely','quality','all','matches','noMatches','find','person','reset'].map(key=>[key,t('metricDesk.'+key)]),
  ]);
  return (
    <>
      <PeriodBlock compact staffPage view={view} invalid={invalid} query={query} />
      {kpi.capped && <Alert tone="info">{t('metrics.capped', { count: METRICS_ROW_CAP })}</Alert>}
      <Card className="@container min-w-0" role="region" aria-labelledby="metrics-staff-title" data-staff-scope={kpi.scope}>
        <CardHeader>
          <h2 id="metrics-staff-title" className="text-base font-semibold">
            {t(`metrics.staff.title.${kpi.scope}`)}
          </h2>
          <Explain label={t('metrics.explain')}>{t('metrics.staff.hint')} {showWorkdays && t('metrics.staff.workdaysHint')}</Explain>
        </CardHeader>
        {kpi.items.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t('metrics.staff.empty')}</p>
          </CardContent>
        ) : (
          <StaffTable key={periodQuery+String(view.withoutProblems)} rows={rows} labels={labels} showWorkdays={showWorkdays}/>
        )}
      </Card>
      {canExportStaffKpi(staff) && kpi.items.length > 0 && (
        <Card data-block="export">
          <CardContent className="flex flex-wrap items-center gap-2 pt-4">
            {/* Обычная ссылка, а не Link: предзагрузка ссылки не должна запускать выгрузку. */}
            <span className="text-sm text-muted-foreground">{t('metricDesk.csvHint')}</span>
            <a href={`/${locale}/agent/metrics/export?report=${STAFF_KPI_REPORT}&${periodQuery}${view.withoutProblems ? '&noProblems=on' : ''}`} download className={buttonVariants({ variant: 'secondary', size: 'small' })} data-export={STAFF_KPI_REPORT}>
              {t('metrics.staff.export')}
            </a>
          </CardContent>
        </Card>
      )}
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
    </>
  );
}
