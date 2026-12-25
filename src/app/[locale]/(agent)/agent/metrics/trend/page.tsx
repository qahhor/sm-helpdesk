import { localizedTitle } from '@/i18n/page-metadata';
import { Suspense } from 'react';
import { getMetricsTrend, type MetricsTrend } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { cn } from '@/ui/cn';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { cell, Explain, head, numeric } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';

export const generateMetadata = localizedTitle('agent.metrics.nav.trend');

// "Показатели", подраздел "Динамика" (план INT1, шаг INT1-4, решение 0435): создано и решено по дням (период до 31 дня)
// или неделям столбиками на SVG по токенам, рядом таблица-двойник с открытыми на конец, сроками и оценками для чтения
// с экрана; ниже карта нагрузки "день недели × час". Видят все сотрудники, как сводку: числа без имён и организаций.

export default async function MetricsTrendPage({ searchParams }: PageProps<'/[locale]/agent/metrics/trend'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="trend" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <TrendContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

/** Уровень клетки карты нагрузки 0-3 по доле от наибольшего значения: текстом число, цветом только подсказка. */
function levelOf(value: number, max: number): 0 | 1 | 2 | 3 {
  if (value <= 0 || max <= 0) return 0;
  const share = value / max;
  return share > 0.66 ? 3 : share > 0.33 ? 2 : 1;
}
const LEVEL_CLASS = ['text-muted-foreground', 'bg-label-blue-bg text-label-blue-fg', 'bg-label-teal-bg text-label-teal-fg', 'bg-primary text-primary-foreground font-semibold'] as const;

function Bars({ trend, title, labelOf }: { trend: MetricsTrend; title: string; labelOf: (bucket: string) => string }) {
  // Координаты в единицах viewBox: на одну корзину 10 единиц, столбик 4, высота 100.
  const max = Math.max(1, ...trend.points.flatMap((p) => [p.created, p.resolved]));
  const height = (value: number) => (value / max) * 100;
  return (
    <svg viewBox={`0 0 ${trend.points.length * 10} 100`} preserveAspectRatio="none" role="img" aria-labelledby="metrics-trend-chart-title" className="h-48 w-full" data-trend-chart>
      <title id="metrics-trend-chart-title">{title}</title>
      {trend.points.map((point, index) => (
        <g key={point.bucket}>
          <title>{labelOf(point.bucket)}</title>
          <rect x={index * 10 + 1} y={100 - height(point.created)} width={4} height={height(point.created)} className="fill-chart-1" />
          <rect x={index * 10 + 5} y={100 - height(point.resolved)} width={4} height={height(point.resolved)} className="fill-chart-2" />
        </g>
      ))}
    </svg>
  );
}

async function TrendContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const { view, invalid, input } = await loadMetricsView(staff, query);
  const { t, format, d, share, number } = await metricsText();
  const trend = await getMetricsTrend(staff, input);
  const day = (bucket: string) => d.date(new Date(`${bucket}T00:00:00Z`), 'UTC');
  const labelOf = (bucket: string) => (trend.unit === 'week' ? t('metrics.trend.weekOf', { date: day(bucket) }) : day(bucket));
  const weekdays = t('metrics.trend.weekdays').split(',');
  const total = trend.points.reduce((sum, p) => sum + p.created, 0);

  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} />
      <Card role="region" aria-labelledby="metrics-trend-title" data-trend-unit={trend.unit}>
        <CardHeader>
          <h2 id="metrics-trend-title" className="text-base font-semibold">
            {t(`metrics.trend.title.${trend.unit}`)}
          </h2>
          <Explain label={t('metrics.explain')}>{t('metrics.trend.hint')}</Explain>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Bars trend={trend} title={t('metrics.trend.chartTitle')} labelOf={labelOf} />
          <ul className="flex flex-wrap gap-4 text-sm" aria-label={t('metrics.trend.legend')}>
            <li className="inline-flex items-center gap-2">
              <span aria-hidden className="size-3 rounded-control bg-chart-1" />
              {t('metrics.trend.columns.created')}
            </li>
            <li className="inline-flex items-center gap-2">
              <span aria-hidden className="size-3 rounded-control bg-chart-2" />
              {t('metrics.trend.columns.resolved')}
            </li>
          </ul>
          {/* Прокручиваемая область получает фокус, чтобы её листали клавишами (WCAG 2.1.1, правило axe scrollable-region-focusable). */}
          <div role="region" aria-label={t('metrics.trend.tableCaption')} tabIndex={0} className="relative overflow-x-auto rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <table className="w-full text-sm" data-trend-table>
              <caption className="sr-only">{t('metrics.trend.tableCaption')}</caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t(`metrics.trend.columns.${trend.unit}`)}</th>
                  <th scope="col" className={head}>{t('metrics.trend.columns.created')}</th>
                  <th scope="col" className={head}>{t('metrics.trend.columns.resolved')}</th>
                  <th scope="col" className={head}>{t('metrics.trend.columns.open')}</th>
                  <th scope="col" className={head}>{t('metrics.trend.columns.firstResponse')}</th>
                  <th scope="col" className={head}>{t('metrics.trend.columns.resolution')}</th>
                  <th scope="col" className={head}>{t('metrics.trend.columns.csat')}</th>
                </tr>
              </thead>
              <tbody>
                {trend.points.map((point) => (
                  <tr key={point.bucket} className="border-b border-border last:border-b-0" data-trend-point={point.bucket}>
                    <th scope="row" className={`${cell} whitespace-nowrap text-start font-medium`}>{labelOf(point.bucket)}</th>
                    <td className={numeric}>{format.number(point.created)}</td>
                    <td className={numeric}>{format.number(point.resolved)}</td>
                    <td className={numeric}>{format.number(point.open)}</td>
                    <td className={numeric}>{share(point.firstResponsePercent)}</td>
                    <td className={numeric}>{share(point.resolutionPercent)}</td>
                    <td className={numeric}>
                      {number(point.csatAverage, 2)}
                      {point.rated > 0 && <span className="block text-xs text-muted-foreground">{t('metrics.trend.rated', { count: point.rated })}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card role="region" aria-labelledby="metrics-heatmap-title">
        <CardHeader>
          <h2 id="metrics-heatmap-title" className="text-base font-semibold">
            {t('metrics.trend.heatmapTitle')}
          </h2>
          <Explain label={t('metrics.explain')}>{t('metrics.trend.heatmapHint', { timeZone: trend.timeZone })}</Explain>
        </CardHeader>
        <CardContent>
          {total === 0 ? (
            <p className="text-sm text-secondary-foreground">{t('metrics.trend.empty')}</p>
          ) : (
            // Карта на 24 часа шире узкого окна: область прокрутки с фокусом и подписью, как у таблицы выше.
            <div role="region" aria-label={t('metrics.trend.heatmapTitle')} tabIndex={0} className="relative overflow-x-auto rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <table className="text-xs tabular-nums" data-heatmap>
              <caption className="sr-only">{t('metrics.trend.heatmapTitle')}</caption>
              <thead>
                <tr>
                  <td />
                  {Array.from({ length: 24 }, (_, hour) => (
                    <th key={hour} scope="col" className="px-1 py-1 text-center font-medium text-secondary-foreground">
                      {hour}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {trend.heatmap.map((hours, weekday) => (
                  <tr key={weekday}>
                    <th scope="row" className="pe-2 text-start font-medium">{weekdays[weekday] ?? weekday + 1}</th>
                    {hours.map((value, hour) => (
                      <td key={hour} className={cn('min-w-7 rounded-control px-1 py-1 text-center', LEVEL_CLASS[levelOf(value, trend.heatmapMax)])} data-heat={`${weekday + 1}-${hour}`}>
                        {value > 0 ? format.number(value) : ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
