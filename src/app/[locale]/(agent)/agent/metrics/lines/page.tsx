import { localizedTitle } from '@/i18n/page-metadata';
import { Suspense } from 'react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { type Breakdown, canReviewCsat, canSeeBreakdown, CSAT_REVIEW_MAX, getMetricsBreakdown, getPickupBreakdown, getSlaBreakdown, type PickupBreakdown, type SlaBreakdown, LOW_RATINGS_LIMIT, METRICS_REPORTS, METRICS_ROW_CAP, type SlaByCategory, slaByCategory } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Label } from '@/ui/components/label';
import { RowsLimit } from '@/ui/components/RowsLimit';
import { Textarea } from '@/ui/components/textarea';
import { TicketRef } from '@/ui/components/TicketRef';
import { saveCsatReviewAction } from '../actions';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { cell, Explain, numeric, Stat } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { RowTh, Table, Td, THead, Th, Tr } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.metrics.nav.lines');

// "Показатели", подраздел "Линии и сроки" (FR-MET-01, 03, 04, 07, FR-LINE-08; план M8, задача 9, решения 14-16;
// решение 0305): сроки и время ответа, решённые по линиям, срез по организациям и модулям, низкие оценки с заметками
// разбора и выгрузки CSV. Срез и выгрузку видят Customer Care, продукт, администратор и руководители линий.

const MAX_PAGES = 40;

const pagesOf = (value: string | undefined): number => {
  const pages = Number(value);
  return Number.isInteger(pages) && pages >= 1 && pages <= MAX_PAGES ? pages : 1;
};

export default async function MetricsLinesPage({ searchParams }: PageProps<'/[locale]/agent/metrics/lines'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="lines" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <LinesContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

async function LinesContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const { view, invalid, periodQuery, empty } = await loadMetricsView(staff, query);
  const { t, format, d, locale, number, share, duration, quietMinutes, bar } = await metricsText();
  const { period, overview } = view;
  const canBreakdown = canSeeBreakdown(staff);
  const canReview = canReviewCsat(staff);
  const orgPages = pagesOf(firstParam(query.orgPages));
  const modulePages = pagesOf(firstParam(query.modulePages));
  const range = { period: period.preset, from: period.fromDay, to: period.toDay };
  const [orgs, modules, slaLines, slaPeople, slaCategories, pickup] =
    canBreakdown && !empty
      ? await Promise.all([
          getMetricsBreakdown(staff, { ...range, by: 'org', pages: orgPages, locale }),
          getMetricsBreakdown(staff, { ...range, by: 'module', pages: modulePages, locale }),
          getSlaBreakdown(staff, { ...range, by: 'queue' }),
          getSlaBreakdown(staff, { ...range, by: 'assignee' }),
          slaByCategory(staff, range),
          getPickupBreakdown(staff, range),
        ])
      : [null, null, null, null, null, null];

  // Соблюдение SLA по категориям клиентов (план ST1, Б5): первый ответ и решение вместе, цель стратегии больше 95%.
  const categoryTable = (data: SlaByCategory) => (
    <Card className="overflow-x-auto" role="region" aria-labelledby="metrics-sla-categories" data-block="sla-categories">
      <CardHeader>
        <h2 id="metrics-sla-categories" className="text-base font-semibold">
          {t('metrics.slaCategories.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('metrics.slaCategories.hint')}</p>
      </CardHeader>
      <Table>
        <THead>
          <tr>
            <Th>{t('metrics.slaCategories.category')}</Th>
            <Th className="text-end">{t('metrics.slaCategories.created')}</Th>
            <Th className="text-end">{t('metrics.slaCategories.firstResponse')}</Th>
            <Th className="text-end">{t('metrics.slaCategories.resolution')}</Th>
            <Th className="text-end">{t('metrics.slaCategories.compliance')}</Th>
          </tr>
        </THead>
        <tbody>
          {[...data.items, data.total].map((row, i, all) => {
            const isTotal = i === all.length - 1;
            return (
              <Tr key={isTotal ? 'total' : (row.category ?? 'none')} data-sla-category={isTotal ? 'total' : (row.category ?? 'none')}>
                <th scope="row" className={`${cell} text-start ${isTotal ? 'font-semibold' : 'font-medium'}`}>
                  {isTotal ? t('metrics.slaCategories.total') : row.category ? t('metrics.nps.category', { category: row.category }) : t('metrics.slaCategories.none')}
                </th>
                <td className={numeric}>{format.number(row.created)}</td>
                <td className={numeric}>{share(row.firstResponse.total > 0 ? Math.round((row.firstResponse.ok / row.firstResponse.total) * 1000) / 10 : null)}</td>
                <td className={numeric}>{share(row.resolution.total > 0 ? Math.round((row.resolution.ok / row.resolution.total) * 1000) / 10 : null)}</td>
                <td className={numeric}>
                  {share(row.percent)}
                  {row.decided > 0 && <span className="block text-xs text-muted-foreground">{t('metrics.overview.slaOf', { ok: row.ok, total: row.decided })}</span>}
                </td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </Card>
  );

  // Срез нарушений сроков (аудит удобства, С11; решение 0317): доля в срок и число нарушений по первому ответу и
  // решению; число нарушений исполнителя ведёт в очередь "Срок нарушен" с отбором по нему.
  const slaTable = (data: SlaBreakdown, kind: 'queue' | 'assignee') => {
    const titleId = `metrics-sla-${kind}`;
    const nameOf = (key: string | null, name: string | null) =>
      kind === 'queue' ? (key && t.has(`metrics.lines.names.${key}`) ? t(`metrics.lines.names.${key}`) : (key ?? '')) : (name ?? (key ? t('metrics.breaches.unknownStaff') : t('metrics.breaches.noAssignee')));
    const breached = (count: number, key: string | null) =>
      kind === 'assignee' && count > 0 ? (
        <Link href={`/agent/queues?queue=breached&assignee=${key ?? 'none'}`} className="text-link underline-offset-2 hover:underline" data-breached-link="">
          {format.number(count)}
        </Link>
      ) : (
        format.number(count)
      );
    return (
      <Card className="overflow-x-auto" role="region" aria-labelledby={titleId} data-sla-breakdown={kind}>
        <CardHeader>
          <h2 id={titleId} className="text-base font-semibold">{t(kind === 'queue' ? 'metrics.breaches.linesTitle' : 'metrics.breaches.peopleTitle')}</h2>
          <Explain label={t('metrics.explain')}>{t('metrics.breaches.hint')}</Explain>
        </CardHeader>
        {data.items.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t('metrics.breaches.empty')}</p>
          </CardContent>
        ) : (
          <Table>
            <THead>
              <tr>
                <Th>{t(kind === 'queue' ? 'metrics.breaches.line' : 'metrics.breaches.assignee')}</Th>
                <Th>{t('metrics.breaches.created')}</Th>
                <Th>{t('metrics.breaches.firstResponse')}</Th>
                <Th>{t('metrics.breaches.firstResponseBreached')}</Th>
                <Th>{t('metrics.breaches.resolution')}</Th>
                <Th>{t('metrics.breaches.resolutionBreached')}</Th>
              </tr>
            </THead>
            <RowsLimit showAll={t('metrics.showAllRows', { count: data.items.length })}>
              {data.items.map((item) => (
                <Tr key={item.key ?? 'none'} data-sla-row={item.key ?? 'none'}>
                  <th scope="row" className={`${cell} text-start font-medium`}>{nameOf(item.key, item.name)}</th>
                  <td className={numeric}>{format.number(item.created)}</td>
                  <td className={numeric}>{share(item.firstResponse.percent)}</td>
                  <td className={numeric}>{breached(item.firstResponse.breached, item.key)}</td>
                  <td className={numeric}>{share(item.resolution.percent)}</td>
                  <td className={numeric}>{breached(item.resolution.breached, item.key)}</td>
                </Tr>
              ))}
            </RowsLimit>
          </Table>
        )}
      </Card>
    );
  };

  // Внутренний срок "взять в работу" после передачи на линию (FR-LINE-06; план HDR2, 1.3).
  const pickupTable = (data: PickupBreakdown) => (
    <Card className="overflow-x-auto" role="region" aria-labelledby="metrics-pickup" data-block="pickup">
      <CardHeader>
        <h2 id="metrics-pickup" className="text-base font-semibold">{t('metrics.pickup.title')}</h2>
        <Explain label={t('metrics.explain')}>{t('metrics.pickup.hint')}</Explain>
      </CardHeader>
      <Table>
        <THead>
          <tr>
            <Th>{t('metrics.pickup.line')}</Th>
            <Th numeric>{t('metrics.pickup.total')}</Th>
            <Th numeric>{t('metrics.pickup.percent')}</Th>
            <Th numeric>{t('metrics.pickup.missed')}</Th>
          </tr>
        </THead>
        <tbody>
          {data.items.map((item) => (
            <Tr key={item.line} data-pickup={item.line}>
              <RowTh>{t.has(`ticket.lines.${item.line}`) ? t(`ticket.lines.${item.line}`) : item.line}</RowTh>
              <Td numeric>{format.number(item.total)}</Td>
              <Td numeric>{share(item.percent)}</Td>
              <Td numeric>{format.number(item.missed)}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );

  const breakdownTable = (data: Breakdown, kind: 'org' | 'module', pages: number) => (
    <Card className="overflow-x-auto" id={`metrics-${kind}`} data-breakdown={kind}>
      <CardHeader>
        <h2 className="text-base font-semibold">{t(kind === 'org' ? 'metrics.breakdown.orgsTitle' : 'metrics.breakdown.modulesTitle')}</h2>
        <Explain label={t('metrics.explain')}>{t('metrics.breakdown.hint')}</Explain>
      </CardHeader>
      <Table>
        <THead>
          <tr>
            <Th>{t(kind === 'org' ? 'metrics.breakdown.org' : 'metrics.breakdown.module')}</Th>
            <Th>{t('metrics.breakdown.created')}</Th>
            <Th>{t('metrics.breakdown.resolved')}</Th>
            <Th>{t('metrics.breakdown.firstResponse')}</Th>
            <Th>{t('metrics.breakdown.resolution')}</Th>
            <Th>{t('metrics.breakdown.csatCount')}</Th>
            <Th>{t('metrics.breakdown.csatAverage')}</Th>
          </tr>
        </THead>
        <RowsLimit showAll={t('metrics.showAllRows', { count: data.items.length })}>
          {data.items.map((item) => (
            <Tr key={item.key ?? 'none'}>
              <th scope="row" className={`${cell} text-start font-medium wrap-anywhere`}>
                {kind === 'org' && item.key ? (
                  <Link href={`/agent/organizations/${item.key}`} className="text-link underline-offset-2 hover:underline">
                    {item.name ?? t('metrics.breakdown.unknown')}
                  </Link>
                ) : (
                  (item.name ?? t(item.key === null && kind === 'module' ? 'metrics.breakdown.noModule' : 'metrics.breakdown.unknown'))
                )}
              </th>
              <td className={numeric}>{format.number(item.created)}</td>
              <td className={numeric}>{format.number(item.resolved)}</td>
              <td className={numeric}>{share(item.firstResponsePercent)}</td>
              <td className={numeric}>{share(item.resolutionPercent)}</td>
              <td className={numeric}>{format.number(item.csatCount)}</td>
              <td className={numeric}>{number(item.csatAverage, 2)}</td>
            </Tr>
          ))}
        </RowsLimit>
      </Table>
      {data.hasMore && pages < MAX_PAGES && (
        <CardContent className="pt-4">
          <Link
            href={`/agent/metrics/lines?${periodQuery}&orgPages=${kind === 'org' ? pages + 1 : orgPages}&modulePages=${kind === 'module' ? pages + 1 : modulePages}`}
            className={buttonVariants({ variant: 'secondary', size: 'small' })}
          >
            {t('metrics.breakdown.more')}
          </Link>
        </CardContent>
      )}
    </Card>
  );

  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} />
      {empty ? (
        <Card>
          <EmptyState title={t('metrics.empty.title')} text={t('metrics.empty.text')} />
        </Card>
      ) : (
        <>
          {view.capped && <Alert tone="info">{t('metrics.capped', { count: METRICS_ROW_CAP })}</Alert>}

          <section aria-labelledby="metrics-sla" className="flex flex-col gap-3">
            <h2 id="metrics-sla" className="text-base font-semibold">
              {t('metrics.overview.slaTitle')}
            </h2>
            <dl className="grid grid-cols-1 gap-3 tablet:grid-cols-2 laptop:grid-cols-3">
              <Stat id="first-response-sla" label={t('metrics.overview.firstResponseSla')} value={share(overview.firstResponse.percent)} quiet={overview.firstResponse.percent === null}>
                {t('metrics.overview.slaOf', { ok: overview.firstResponse.ok, total: overview.firstResponse.total })}
              </Stat>
              <Stat id="resolution-sla" label={t('metrics.overview.resolutionSla')} value={share(overview.resolution.percent)} quiet={overview.resolution.percent === null}>
                {t('metrics.overview.slaOf', { ok: overview.resolution.ok, total: overview.resolution.total })}
              </Stat>
              <Stat id="resolved" label={t('metrics.overview.resolved')} value={format.number(overview.resolved)} />
              <Stat
                id="first-response-time"
                label={t('metrics.overview.firstResponseTime')}
                value={duration(overview.firstResponseTime.averageMinutes)}
                quiet={quietMinutes(overview.firstResponseTime.averageMinutes)}
              >
                {t('metrics.overview.median')}: {duration(overview.firstResponseTime.medianMinutes)}, {t('metrics.overview.basedOn', { count: overview.firstResponseTime.count })}
              </Stat>
              <Stat id="resolution-time" label={t('metrics.overview.resolutionTime')} value={duration(overview.resolutionTime.averageMinutes)} quiet={quietMinutes(overview.resolutionTime.averageMinutes)}>
                {t('metrics.overview.median')}: {duration(overview.resolutionTime.medianMinutes)}, {t('metrics.overview.basedOn', { count: overview.resolutionTime.count })}
              </Stat>
              <Stat id="closed" label={t('metrics.overview.closed')} value={format.number(overview.closed)} />
            </dl>
            <Explain label={t('metrics.explain')}>
              {t('metrics.overview.slaHint')} {t('metrics.overview.timeHint')}
            </Explain>
          </section>

          <Card className="overflow-x-auto" id="metrics-lines" data-block="lines">
            <CardHeader>
              <h2 className="text-base font-semibold">{t('metrics.lines.title')}</h2>
            </CardHeader>
            <Table>
              <THead>
                <tr>
                  <Th>{t('metrics.lines.line')}</Th>
                  <Th>{t('metrics.lines.resolved')}</Th>
                  <Th>{t('metrics.lines.share')}</Th>
                  <Th>{t('metrics.lines.averageTime')}</Th>
                </tr>
              </THead>
              <RowsLimit showAll={t('metrics.showAllRows', { count: view.lines.rows.length })}>
                {view.lines.rows.map((row) => (
                  <Tr key={row.line} data-line={row.line}>
                    <th scope="row" className={`${cell} text-start font-medium`}>{t(`metrics.lines.names.${row.line}`)}</th>
                    <td className={numeric}>{format.number(row.resolved)}</td>
                    <td className={numeric}>
                      <span className="flex items-center gap-2">
                        {bar(row.percent, t('metrics.lines.shareOf', { name: t(`metrics.lines.names.${row.line}`) }))}
                        {share(row.percent)}
                      </span>
                    </td>
                    <td className={numeric}>{duration(row.averageMinutes)}</td>
                  </Tr>
                ))}
              </RowsLimit>
            </Table>
            <CardContent className="flex flex-col gap-2 pt-4">
              <p className="text-sm font-medium" data-returns={view.lines.returns}>
                {t('metrics.lines.returns', { count: view.lines.returns })}
              </p>
              <Explain label={t('metrics.explain')}>{t('metrics.lines.hint')}</Explain>
            </CardContent>
          </Card>

          {slaLines && slaTable(slaLines, 'queue')}
          {pickup && pickup.items.length > 0 && pickupTable(pickup)}
          {slaPeople && slaTable(slaPeople, 'assignee')}
          {slaCategories && categoryTable(slaCategories)}
          {orgs && breakdownTable(orgs, 'org', orgPages)}
          {modules && breakdownTable(modules, 'module', modulePages)}

          <Card className="overflow-x-auto" id="low-ratings" data-block="low-ratings">
            <CardHeader>
              <h2 className="text-base font-semibold">{t('metrics.low.title')}</h2>
              <Explain label={t('metrics.explain')}>{t('metrics.low.hint')}</Explain>
            </CardHeader>
            {view.lowRatings.items.length === 0 ? (
              <CardContent>
                <p className="text-sm text-secondary-foreground">{t('metrics.low.empty')}</p>
              </CardContent>
            ) : (
              <Table>
                <THead>
                  <tr>
                    <Th>{t('metrics.low.number')}</Th>
                    <Th>{t('metrics.low.score')}</Th>
                    <Th>{t('metrics.low.reason')}</Th>
                    <Th>{t('metrics.low.org')}</Th>
                    <Th>{t('metrics.low.assignee')}</Th>
                    <Th>{t('metrics.low.note')}</Th>
                  </tr>
                </THead>
                <RowsLimit showAll={t('metrics.showAllRows', { count: view.lowRatings.items.length })}>
                  {view.lowRatings.items.map((item) => (
                    <Tr key={item.number} data-low={item.number}>
                      <th scope="row" className={`${cell} text-start font-medium whitespace-nowrap`}>
                        <TicketRef number={item.number} />
                      </th>
                      <td className={numeric}>{item.score}</td>
                      <td className={`${cell} wrap-anywhere`}>
                        {item.reason && t.has(`metrics.low.reasons.${item.reason}`) ? t(`metrics.low.reasons.${item.reason}`) : t('metrics.low.noReason')}
                        {item.comment && <span className="block text-secondary-foreground">{item.comment}</span>}
                      </td>
                      <td className={`${cell} wrap-anywhere`}>{item.orgName ?? t('metrics.breakdown.unknown')}</td>
                      <td className={cell}>{item.assigneeName ?? t('metrics.low.noAssignee')}</td>
                      <td className={`${cell} wrap-anywhere`}>
                        {item.reviewNote ? (
                          <>
                            <span className="block whitespace-pre-wrap" data-review-note>
                              {item.reviewNote}
                            </span>
                            {item.reviewedOn && (
                              <span className="block text-xs text-muted-foreground">
                                {t('metrics.low.noteBy', { name: item.reviewedByName ?? '', date: d.dateTime(item.reviewedOn, view.timeZone) })}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-secondary-foreground">{t('metrics.low.noNote')}</span>
                        )}
                        {canReview && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-sm text-link">{t(item.reviewNote ? 'metrics.low.edit' : 'metrics.low.write')}</summary>
                            <form action={saveCsatReviewAction} className="mt-2 flex flex-col gap-2">
                              <input type="hidden" name="number" value={item.number} />
                              <input type="hidden" name="back" value={periodQuery} />
                              <Label htmlFor={`review-${item.number}`}>{t('metrics.low.noteLabel', { number: item.number })}</Label>
                              <Textarea id={`review-${item.number}`} name="note" required maxLength={CSAT_REVIEW_MAX} defaultValue={item.reviewNote ?? ''} className="min-h-20" />
                              <SubmitButton size="small" className="self-start">
                                {t('metrics.low.save')}
                              </SubmitButton>
                            </form>
                          </details>
                        )}
                      </td>
                    </Tr>
                  ))}
                </RowsLimit>
              </Table>
            )}
            {view.lowRatings.capped && (
              <CardContent className="pt-4">
                <p className="text-sm text-muted-foreground">{t('metrics.low.capped', { count: LOW_RATINGS_LIMIT })}</p>
              </CardContent>
            )}
          </Card>

          {canBreakdown && (
            <Card data-block="export">
              <CardHeader>
                <h2 className="text-base font-semibold">{t('metrics.export.title')}</h2>
                <p className="text-sm text-muted-foreground">{t('metrics.export.hint')}</p>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {METRICS_REPORTS.filter((report) => report !== 'pilot').map((report) => (
                  // Обычная ссылка, а не Link: предзагрузка ссылки не должна запускать выгрузку.
                  <a key={report} href={`/${locale}/agent/metrics/export?report=${report}&${periodQuery}`} download className={buttonVariants({ variant: 'secondary', size: 'small' })} data-export={report}>
                    {t(`metrics.export.${report}`)}
                  </a>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </>
  );
}
