import { localizedTitle } from '@/i18n/page-metadata';
import { contactsEnabled } from '@/modules/hdt/api/contacts';
import { Suspense } from 'react';
import { firstParam } from '@/lib/search-params';
import { Link } from '@/i18n/navigation';
import type { StaffContext } from '@/modules/hdc/api';
import { getQaMetrics, QA_CRITERIA } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { RowsLimit } from '@/ui/components/RowsLimit';
import { TextLink } from '@/ui/components/TextLink';
import { TicketRef } from '@/ui/components/TicketRef';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { cell, Explain, head, numeric } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';

export const generateMetadata = localizedTitle('agent.metrics.nav.quality');

// "Показатели", подраздел "Качество ответов" (план SQ1, шаг SQ1-5; решение 0425): выборка решённых обращений на
// проверку по чек-листу, сводка по сотрудникам по имени (без рейтинга, это не KPI) и список проверок. Проверяют
// Customer Care и администратор; сотрудник видит свои проверки и свою сводку.

export default async function MetricsQualityPage({ searchParams }: PageProps<'/[locale]/agent/metrics/quality'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="quality" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <QualityContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

async function QualityContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const { view, invalid, input, periodQuery } = await loadMetricsView(staff, query);
  const sample = firstParam(query.sample);
  const mode = sample === 'baseline' || sample === 'repeat' ? sample : 'risk';
  const qa = await getQaMetrics(staff, { ...input, sample: mode });
  const { t, format, d, none, share } = await metricsText();
  const reviewHref = (number: number, agent: string) => `/agent/metrics/quality/review?${new URLSearchParams({ number: String(number), agent }).toString()}${periodQuery ? `&${periodQuery}` : ''}`;
  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} problems={false} />
      {['admin','care'].includes(staff.actor.staffRole) && await contactsEnabled() && <TextLink href="/agent/contacts?view=review">{t('ccw.review')}</TextLink>}
      {firstParam(query.qaDone) === 'saved' && <Alert tone="success">{t('metrics.qa.saved')}</Alert>}
      <section aria-labelledby="metrics-qa" className="flex flex-col gap-3" data-block="qa">
        <h2 id="metrics-qa" className="text-base font-semibold">
          {t('metrics.qa.title')}
        </h2>
        {qa.coverage && <p className="rounded-card border border-border bg-card p-4" data-review-coverage>
          <strong>{t('metrics.review.coverage')} · {qa.coverage.total ? share(qa.coverage.checked / qa.coverage.total * 100) : t('metrics.none')}</strong>
          <span className="block text-sm text-secondary-foreground">{t('metrics.review.coverageNote', qa.coverage)}</span>
        </p>}
        <Explain label={t('metrics.explain')}>{t(qa.canReview ? 'metrics.qa.hint' : 'metrics.qa.hintOwn')}</Explain>
      </section>

      {qa.canReview && (
        <Card className="overflow-x-auto" id="qa-sample" data-block="qa-sample">
          <CardHeader>
            <h2 className="text-base font-semibold">{t('metrics.qa.sample')}</h2>
            <div className="flex flex-wrap gap-3 text-sm">
              {['risk','baseline','repeat'].map(k => <Link key={k} aria-current={mode === k ? 'page' : undefined}
                className={'inline-flex min-h-control items-center rounded-control px-2 hover:underline '+(mode===k?'bg-selected font-semibold text-selected-foreground':'text-link')}
                href={`/agent/metrics/quality?${periodQuery}&sample=${k}#qa-sample`}>{t(`metrics.p1.${k}`)}</Link>)}
            </div>
            {mode === 'risk' && <p className="text-sm text-muted-foreground">{t('metrics.qa.sampleHint')}</p>}
          </CardHeader>
          {qa.sample.length === 0 ? (
            <CardContent>
              <p className="text-sm text-secondary-foreground">{t('metrics.qa.noSample')}</p>
            </CardContent>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t('metrics.qa.ticket')}</th>
                  <th scope="col" className={head}>{t('metrics.qa.agent')}</th>
                  <th scope="col" className={head}>{t('metrics.qa.csat')}</th>
                  <th scope="col" className={head}>{t('metrics.qa.replies')}</th>
                  <th scope="col" className={head}>{t('metrics.qa.resolved')}</th>
                  <th scope="col" className={head}>
                    <span className="sr-only">{t('metrics.qa.action')}</span>
                  </th>
                </tr>
              </thead>
              <RowsLimit showAll={t('metrics.showAllRows', { count: qa.sample.length })}>
                {qa.sample.map((row) => (
                  <tr key={`${row.number}:${row.agentId}`} className="border-b border-border last:border-b-0" data-qa-sample={row.number}>
                    <th scope="row" className={`${cell} text-start font-medium wrap-anywhere`}>
                      <TicketRef number={row.number} />
                      <span className="block font-normal text-secondary-foreground">{row.title}</span>
                    </th>
                    <td className={`${cell} wrap-anywhere`}>{row.agentName || t('metrics.breakdown.unknown')}</td>
                    <td className={numeric}>{row.csatScore ?? none}</td>
                    <td className={numeric}>{format.number(row.replies)}</td>
                    <td className={`${cell} whitespace-nowrap`}>{d.dateTime(row.resolvedOn, view.timeZone)}</td>
                    <td className={cell}>
                      <TextLink href={reviewHref(row.number, row.agentId)} variant="standalone" aria-label={t('metrics.qa.reviewTicket', { number: row.number, name: row.agentName })}>
                        {t('metrics.qa.review')}
                      </TextLink>
                    </td>
                  </tr>
                ))}
              </RowsLimit>
            </table>
          )}
        </Card>
      )}

      <Card className="overflow-x-auto" id="qa-agents" data-block="qa-agents">
        <CardHeader>
          <h2 className="text-base font-semibold">{t(qa.canReview ? 'metrics.qa.agents' : 'metrics.qa.own')}</h2>
          <Explain label={t('metrics.explain')}>{t('metrics.qa.agentsHint')}</Explain>
        </CardHeader>
        {qa.agents.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t('metrics.qa.noReviews')}</p>
          </CardContent>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>{t('metrics.qa.agent')}</th>
                <th scope="col" className={head}>{t('metrics.qa.count')}</th>
                <th scope="col" className={head}>{t('metrics.qa.average')}</th>
                <th scope="col" className={head}>{t('metrics.qa.critical')}</th>
                {QA_CRITERIA.map((key) => (
                  <th key={key} scope="col" className={head}>
                    {t(`metrics.qa.criteria.${key}.short`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {qa.agents.map((row) => (
                <tr key={row.agentId} className="border-b border-border last:border-b-0" data-qa-agent={row.agentId}>
                  <th scope="row" className={`${cell} text-start font-medium wrap-anywhere`}>
                    {row.agentName || t('metrics.breakdown.unknown')}
                  </th>
                  <td className={numeric}>{format.number(row.summary.count)}</td>
                  <td className={numeric} data-qa-average>
                    {share(row.summary.average)}
                  </td>
                  <td className={numeric}>{format.number(row.summary.critical)}</td>
                  {QA_CRITERIA.map((key) => (
                    <td key={key} className={numeric}>
                      {share(row.summary.criteria[key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {qa.reviews.length > 0 && (
        <Card className="overflow-x-auto" id="qa-reviews" data-block="qa-reviews">
          <CardHeader>
            <h2 className="text-base font-semibold">{t('metrics.qa.reviews')}</h2>
          </CardHeader>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>{t('metrics.qa.when')}</th>
                <th scope="col" className={head}>{t('metrics.qa.ticket')}</th>
                <th scope="col" className={head}>{t('metrics.qa.agent')}</th>
                <th scope="col" className={head}>{t('metrics.qa.score')}</th>
                <th scope="col" className={head}>{t('metrics.qa.comment')}</th>
              </tr>
            </thead>
            <RowsLimit showAll={t('metrics.showAllRows', { count: qa.reviews.length })}>
              {qa.reviews.map((row) => (
                <tr key={row.reviewId} className="border-b border-border last:border-b-0" data-qa-review={row.number}>
                  <th scope="row" className={`${cell} text-start font-medium whitespace-nowrap`}>
                    {d.dateTime(row.reviewedOn, view.timeZone)}
                    <span className="block text-xs font-normal text-muted-foreground">{t('metrics.qa.by', { name: row.reviewerName })}</span>
                  </th>
                  <td className={`${cell} wrap-anywhere`}>
                    <TicketRef number={row.number} />
                    <span className="block text-secondary-foreground">{row.title}</span>
                  </td>
                  <td className={`${cell} wrap-anywhere`}>{row.agentName || t('metrics.breakdown.unknown')}</td>
                  <td className={numeric} data-qa-score>
                    {share(row.score)}
                    {row.critical && <span className="block text-xs text-destructive-on-bg">{t('metrics.qa.criticalMark')}</span>}
                  </td>
                  <td className={`${cell} wrap-anywhere whitespace-pre-wrap`}>
                    {row.comment ?? <span className="text-secondary-foreground">{t('metrics.qa.noComment')}</span>}
                    {qa.canReview && row.agentId !== staff.actor.userId && (
                      <TextLink href={reviewHref(row.number, row.agentId)} variant="standalone" className="mt-1 block text-sm" aria-label={t('metrics.qa.editTicket', { number: row.number, name: row.agentName })}>
                        {t('metrics.qa.edit')}
                      </TextLink>
                    )}
                  </td>
                </tr>
              ))}
            </RowsLimit>
          </table>
          {qa.capped && (
            <CardContent className="pt-4">
              <p className="text-sm text-muted-foreground">{t('metrics.qa.capped')}</p>
            </CardContent>
          )}
        </Card>
      )}
    </>
  );
}
