import { localizedTitle } from '@/i18n/page-metadata';
import { Suspense } from 'react';
import { canSeeBreakdown, METRICS_ROW_CAP } from '@/modules/hdt/api';
import { ServiceReview } from './_view/ServiceReview';
import type { StaffContext } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { loadMetricsView, type MetricsQuery, metricsText } from './_view/load';
import { MetricsShell, PeriodBlock } from './_view/MetricsShell';
import { Explain, Stat } from './_view/parts';
import { MetricsSkeleton } from './MetricsSkeleton';

export const generateMetadata = localizedTitle('agent.metrics.title');

// "Показатели", подраздел "Обзор" (FR-MET-01, 03, 04; план M8, задача 9; план U1, решение 9; решение 0305): шесть
// главных чисел периода, как на главной Smartup Web (3.01). Остальное по подразделам левой колонки: линии и сроки,
// каналы, AI и Тез, база знаний, пилот. Страницу видят все сотрудники. Право проверяется до начала потока; расчёт
// идёт под заготовками (проверка интерфейса, U6).

export default async function MetricsPage({ searchParams }: PageProps<'/[locale]/agent/metrics'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="overview" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <OverviewContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

async function OverviewContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const loaded = await loadMetricsView(staff, query);
  if (canSeeBreakdown(staff)) return <ServiceReview staff={staff} query={query} loaded={loaded} />;
  const { view, invalid, empty } = loaded;
  const { t, format, number, share, duration, quietMinutes } = await metricsText();
  const { overview } = view;
  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} />
      {empty ? (
        <Card>
          <EmptyState title={t('metrics.empty.title')} text={t('metrics.empty.text')} />
        </Card>
      ) : (
        <section aria-labelledby="metrics-overview" className="flex flex-col gap-3">
          {view.capped && <Alert tone="info">{t('metrics.capped', { count: METRICS_ROW_CAP })}</Alert>}
          <h2 id="metrics-overview" className="sr-only">
            {t('metrics.overview.title')}
          </h2>
          <dl className="grid grid-cols-1 gap-3 tablet:grid-cols-2 laptop:grid-cols-3">
            <Stat id="created" label={t('metrics.overview.created')} value={format.number(overview.created)} />
            <Stat id="finished" label={t('metrics.overview.finished')} value={format.number(overview.finished)}>
              {t('metrics.overview.finishedHint')}
            </Stat>
            <Stat id="first-response-sla" label={t('metrics.overview.firstResponseSla')} value={share(overview.firstResponse.percent)} quiet={overview.firstResponse.percent === null}>
              {t('metrics.overview.slaOf', { ok: overview.firstResponse.ok, total: overview.firstResponse.total })}
            </Stat>
            <Stat id="resolution-sla" label={t('metrics.overview.resolutionSla')} value={share(overview.resolution.percent)} quiet={overview.resolution.percent === null}>
              {t('metrics.overview.slaOf', { ok: overview.resolution.ok, total: overview.resolution.total })}
            </Stat>
            <Stat
              id="first-response-time"
              label={t('metrics.overview.firstResponseTime')}
              value={duration(overview.firstResponseTime.averageMinutes)}
              quiet={quietMinutes(overview.firstResponseTime.averageMinutes)}
            >
              {t('metrics.overview.median')}: {duration(overview.firstResponseTime.medianMinutes)}, {t('metrics.overview.basedOn', { count: overview.firstResponseTime.count })}
            </Stat>
            <Stat id="csat" label={t('metrics.overview.csatAverage')} value={number(overview.csat.average, 2)} quiet={overview.csat.average === null}>
              {t('metrics.overview.csatCount')}: {format.number(overview.csat.count)}. {t('metrics.overview.csatHigh')}: {share(overview.csat.highPercent)}
            </Stat>
          </dl>
          <Explain label={t('metrics.explain')}>
            {t('metrics.overview.slaHint')} {t('metrics.overview.timeHint')}
          </Explain>
        </section>
      )}
    </>
  );
}
