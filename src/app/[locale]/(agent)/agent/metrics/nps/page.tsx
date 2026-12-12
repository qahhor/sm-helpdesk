import { localizedTitle } from '@/i18n/page-metadata';
import { Suspense } from 'react';
import type { StaffContext } from '@/modules/hdc/api';
import { canSeeBreakdown, getNpsMetrics, NPS_DETRACTORS_LIMIT, NPS_REPORT, NPS_REVIEW_MAX, NPS_ROW_CAP } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { RowsLimit } from '@/ui/components/RowsLimit';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { saveNpsReviewAction, saveNpsSurveyAction } from '../actions';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { cell, Explain, head, numeric, Stat } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';

export const generateMetadata = localizedTitle('agent.metrics.nav.nps');

// "Показатели", подраздел "NPS" (план SQ1, шаг SQ1-1; решение 0421): индекс NPS по ответам периода (по дате ответа),
// доля ответивших среди спрошенных, распределение 0-10, по месяцам и категориям клиентов, критики с разбором.
// Видят все сотрудники, разбор пишут Customer Care и администратор, выгрузка тем, кому открыт срез по организациям.

export default async function MetricsNpsPage({ searchParams }: PageProps<'/[locale]/agent/metrics/nps'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="nps" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <NpsContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

async function NpsContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const { view, invalid, input, periodQuery } = await loadMetricsView(staff, query);
  const nps = await getNpsMetrics(staff, input);
  const { t, format, d, locale, none, share } = await metricsText();
  const index = (value: number | null) => (value === null ? none : format.number(value, { signDisplay: 'exceptZero' }));
  const { summary } = nps;
  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} problems={false} />
      <section aria-labelledby="metrics-nps" className="flex flex-col gap-3" data-block="nps">
        <h2 id="metrics-nps" className="text-base font-semibold">
          {t('metrics.nps.title')}
        </h2>
        <Explain label={t('metrics.explain')}>{t('metrics.nps.hint')}</Explain>
        <dl className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-4">
          <Stat id="nps-index" label={t('metrics.nps.index')} value={index(summary.index)} quiet={summary.index === null}>
            {t('metrics.nps.answers', { count: summary.count })}
          </Stat>
          <Stat id="nps-promoters" label={t('metrics.nps.groups.promoter')} value={format.number(summary.promoters)} quiet={summary.promoters === 0} />
          <Stat id="nps-passives" label={t('metrics.nps.groups.passive')} value={format.number(summary.passives)} quiet={summary.passives === 0} />
          <Stat id="nps-detractors" label={t('metrics.nps.groups.detractor')} value={format.number(summary.detractors)} quiet={summary.detractors === 0} />
          <Stat id="nps-answered" label={t('metrics.nps.answered')} value={share(nps.windows.answeredPercent)} quiet={nps.windows.answeredPercent === null}>
            {t('metrics.nps.asked', { asked: nps.windows.asked, answered: nps.windows.answered, postponed: nps.windows.postponed, skipped: nps.windows.skipped })}
          </Stat>
        </dl>
        {nps.capped && <p className="text-sm text-muted-foreground">{t('metrics.nps.capped', { count: NPS_ROW_CAP })}</p>}
        {/* Опрос в кабинете включается администратором (решение 0421, п. 7): у Smartup есть свой опрос NPS. */}
        <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="nps-survey">
          <span>{t(nps.surveyEnabled ? 'metrics.nps.survey.on' : 'metrics.nps.survey.off')}</span>
          {nps.canSwitchSurvey && (
            <form action={saveNpsSurveyAction}>
              <input type="hidden" name="enabled" value={nps.surveyEnabled ? 'false' : 'true'} />
              <SubmitButton variant="secondary" size="small">
                {t(nps.surveyEnabled ? 'metrics.nps.survey.disable' : 'metrics.nps.survey.enable')}
              </SubmitButton>
            </form>
          )}
        </div>
      </section>

      {summary.count > 0 && (
        <Card className="overflow-x-auto" data-block="nps-distribution">
          <CardHeader>
            <h2 className="text-base font-semibold">{t('metrics.nps.distribution')}</h2>
          </CardHeader>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>{t('metrics.nps.score')}</th>
                {summary.distribution.map((_, score) => (
                  <th key={score} scope="col" className={head}>
                    {score}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row" className={`${cell} text-start font-medium`}>
                  {t('metrics.nps.count')}
                </th>
                {summary.distribution.map((count, score) => (
                  <td key={score} className={numeric}>
                    {format.number(count)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </Card>
      )}

      {(nps.months.length > 0 || nps.categories.length > 0) && (
        <Card className="overflow-x-auto" data-block="nps-slices">
          <CardHeader>
            <h2 className="text-base font-semibold">{t('metrics.nps.slices')}</h2>
          </CardHeader>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>{t('metrics.nps.slice')}</th>
                <th scope="col" className={head}>{t('metrics.nps.index')}</th>
                <th scope="col" className={head}>{t('metrics.nps.count')}</th>
              </tr>
            </thead>
            <tbody>
              {nps.months.map((row) => (
                <tr key={row.month} className="border-b border-border" data-nps-month={row.month}>
                  <th scope="row" className={`${cell} text-start font-medium`}>
                    {d.month(new Date(`${row.month}-15T00:00:00Z`))}
                  </th>
                  <td className={numeric}>{index(row.summary.index)}</td>
                  <td className={numeric}>{format.number(row.summary.count)}</td>
                </tr>
              ))}
              {nps.categories.map((row) => (
                <tr key={row.category ?? 'none'} className="border-b border-border last:border-b-0" data-nps-category={row.category ?? 'none'}>
                  <th scope="row" className={`${cell} text-start font-medium`}>
                    {row.category ? t('metrics.nps.category', { category: row.category }) : t('metrics.nps.noCategory')}
                  </th>
                  <td className={numeric}>{index(row.summary.index)}</td>
                  <td className={numeric}>{format.number(row.summary.count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card className="overflow-x-auto" id="nps-detractors" data-block="nps-detractors">
        <CardHeader>
          <h2 className="text-base font-semibold">{t('metrics.nps.detractors')}</h2>
          <Explain label={t('metrics.explain')}>{t('metrics.nps.detractorsHint')}</Explain>
        </CardHeader>
        {nps.detractors.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t('metrics.nps.noDetractors')}</p>
          </CardContent>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>{t('metrics.nps.when')}</th>
                <th scope="col" className={head}>{t('metrics.nps.score')}</th>
                <th scope="col" className={head}>{t('metrics.nps.org')}</th>
                <th scope="col" className={head}>{t('metrics.nps.comment')}</th>
                <th scope="col" className={head}>{t('metrics.low.note')}</th>
              </tr>
            </thead>
            <RowsLimit showAll={t('metrics.showAllRows', { count: nps.detractors.length })}>
              {nps.detractors.map((item) => (
                <tr key={item.responseId} className="border-b border-border last:border-b-0" data-nps-detractor={item.responseId}>
                  <th scope="row" className={`${cell} text-start font-medium whitespace-nowrap`}>
                    {d.dateTime(item.answeredOn, view.timeZone)}
                  </th>
                  <td className={numeric}>{item.score}</td>
                  <td className={`${cell} wrap-anywhere`}>
                    {item.orgName || t('metrics.breakdown.unknown')}
                    {item.userName && <span className="block text-secondary-foreground">{item.userName}</span>}
                  </td>
                  <td className={`${cell} wrap-anywhere whitespace-pre-wrap`}>{item.comment ?? <span className="text-secondary-foreground">{t('metrics.nps.noComment')}</span>}</td>
                  <td className={`${cell} wrap-anywhere`}>
                    {item.review ? (
                      <>
                        <span className="block whitespace-pre-wrap" data-review-note>
                          {item.review.note}
                        </span>
                        <span className="block text-xs text-muted-foreground">{t('metrics.low.noteBy', { name: item.review.by, date: d.dateTime(item.review.on, view.timeZone) })}</span>
                      </>
                    ) : (
                      <span className="text-secondary-foreground">{t('metrics.low.noNote')}</span>
                    )}
                    {nps.canReview && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-sm text-link">{t(item.review ? 'metrics.low.edit' : 'metrics.low.write')}</summary>
                        <form action={saveNpsReviewAction} className="mt-2 flex flex-col gap-2">
                          <input type="hidden" name="responseId" value={item.responseId} />
                          <input type="hidden" name="back" value={periodQuery} />
                          <Label htmlFor={`nps-review-${item.responseId}`}>{t('metrics.nps.noteLabel', { org: item.orgName })}</Label>
                          <Textarea id={`nps-review-${item.responseId}`} name="note" required maxLength={NPS_REVIEW_MAX} defaultValue={item.review?.note ?? ''} className="min-h-20" />
                          <SubmitButton size="small" className="self-start">
                            {t('metrics.low.save')}
                          </SubmitButton>
                        </form>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </RowsLimit>
          </table>
        )}
        {nps.detractors.length >= NPS_DETRACTORS_LIMIT && (
          <CardContent className="pt-4">
            <p className="text-sm text-muted-foreground">{t('metrics.low.capped', { count: NPS_DETRACTORS_LIMIT })}</p>
          </CardContent>
        )}
      </Card>

      {canSeeBreakdown(staff) && summary.count > 0 && (
        <Card data-block="export">
          <CardHeader>
            <h2 className="text-base font-semibold">{t('metrics.export.title')}</h2>
            <p className="text-sm text-muted-foreground">{t('metrics.nps.exportHint')}</p>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {/* Обычная ссылка, а не Link: предзагрузка ссылки не должна запускать выгрузку. */}
            <a href={`/${locale}/agent/metrics/export?report=${NPS_REPORT}&${periodQuery}`} download className={buttonVariants({ variant: 'secondary', size: 'small' })} data-export={NPS_REPORT}>
              {t('metrics.export.nps')}
            </a>
          </CardContent>
        </Card>
      )}
    </>
  );
}
