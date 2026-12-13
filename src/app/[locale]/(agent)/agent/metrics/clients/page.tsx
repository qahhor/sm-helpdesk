import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import type { StaffContext } from '@/modules/hdc/api';
import { breachPercent, canSeeBreakdown, CLIENT_ATTENTION_LIMIT, CLIENT_HEALTH_DAYS, CLIENT_HEALTH_NPS_DAYS, CLIENT_THRESHOLDS, clientsAttention } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { RowsLimit } from '@/ui/components/RowsLimit';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { metricsText } from '../_view/load';
import { MetricsShell } from '../_view/MetricsShell';
import { cell, Explain, head, numeric } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';

export const generateMetadata = localizedTitle('agent.metrics.nav.clients');

// "Показатели", подраздел "Клиенты" (план SQ1, шаг SQ1-6; решение 0426): организации с признаками, что клиенту нужно
// внимание, за 180 дней (NPS за 90). Признаки из данных, без ярлыков. Видят те, кому открыт срез по организациям,
// остальным подраздел не показывается и отвечает 404. Период страницы не действует: окно постоянное.

export default async function MetricsClientsPage({ searchParams }: PageProps<'/[locale]/agent/metrics/clients'>) {
  const staff = await requireStaffActor();
  if (!canSeeBreakdown(staff)) notFound();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="clients" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <ClientsContent staff={staff} />
      </Suspense>
    </MetricsShell>
  );
}

async function ClientsContent({ staff }: { staff: StaffContext }) {
  const { rows, capped } = await clientsAttention(staff);
  const { t, format, share } = await metricsText();
  return (
    <>
      <section aria-labelledby="metrics-clients" className="flex flex-col gap-3" data-block="clients">
        <h2 id="metrics-clients" className="text-base font-semibold">
          {t('metrics.clients.title')}
        </h2>
        <Explain label={t('metrics.explain')}>
          {t('metrics.clients.hint', { days: CLIENT_HEALTH_DAYS, npsDays: CLIENT_HEALTH_NPS_DAYS, low: CLIENT_THRESHOLDS.lowRatings, reopened: CLIENT_THRESHOLDS.reopened, percent: CLIENT_THRESHOLDS.breachPercent, min: CLIENT_THRESHOLDS.breachMinDecided })}
        </Explain>
      </section>
      <Card className="overflow-x-auto" data-block="clients-attention">
        <CardHeader>
          <h2 className="text-base font-semibold">{t('metrics.clients.attention', { count: rows.length })}</h2>
        </CardHeader>
        {rows.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t('metrics.clients.none')}</p>
          </CardContent>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>{t('metrics.clients.org')}</th>
                <th scope="col" className={head}>{t('metrics.clients.flags')}</th>
                <th scope="col" className={head}>{t('metrics.clients.created')}</th>
                <th scope="col" className={head}>{t('metrics.clients.low')}</th>
                <th scope="col" className={head}>{t('metrics.clients.reopened')}</th>
                <th scope="col" className={head}>{t('metrics.clients.breaches')}</th>
                <th scope="col" className={head}>{t('metrics.clients.detractors')}</th>
              </tr>
            </thead>
            <RowsLimit showAll={t('metrics.showAllRows', { count: rows.length })}>
              {rows.map((row) => (
                <tr key={row.orgId} className="border-b border-border last:border-b-0" data-client-attention={row.orgId}>
                  <th scope="row" className={`${cell} text-start font-medium wrap-anywhere`}>
                    <TextLink href={`/agent/organizations/${row.orgId}`} variant="standalone">
                      {row.orgName || t('metrics.breakdown.unknown')}
                    </TextLink>
                    {row.category && <span className="block text-xs font-normal text-muted-foreground">{t('metrics.nps.category', { category: row.category })}</span>}
                  </th>
                  <td className={cell}>
                    <span className="flex flex-wrap gap-1">
                      {row.flags.map((flag) => (
                        <span key={flag} data-flag={flag}>
                          <StatusLabel tone="danger">{t(`metrics.clients.flag.${flag}`)}</StatusLabel>
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className={numeric}>
                    {format.number(row.created)}
                    {row.urgent > 0 && <span className="block text-xs text-muted-foreground">{t('metrics.clients.urgent', { count: row.urgent })}</span>}
                  </td>
                  <td className={numeric}>{format.number(row.low)}</td>
                  <td className={numeric}>{format.number(row.reopened)}</td>
                  <td className={numeric}>{share(breachPercent(row))}</td>
                  <td className={numeric}>{row.npsAnswers === 0 ? t('metrics.clients.noNps') : t('metrics.clients.npsValue', { detractors: row.npsDetractors, answers: row.npsAnswers })}</td>
                </tr>
              ))}
            </RowsLimit>
          </table>
        )}
        {(capped || rows.length >= CLIENT_ATTENTION_LIMIT) && (
          <CardContent className="pt-4">
            <p className="text-sm text-muted-foreground">{t('metrics.clients.capped', { count: CLIENT_ATTENTION_LIMIT })}</p>
          </CardContent>
        )}
      </Card>
    </>
  );
}
