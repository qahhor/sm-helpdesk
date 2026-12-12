import { localizedTitle } from '@/i18n/page-metadata';
import { Suspense } from 'react';
import { canSeeBreakdown, METRICS_ROW_CAP } from '@/modules/hdt/api';
import { CHANNELS_REPORT, type ChannelReport, getChannelReport } from '@/modules/hdh/api/usage-view';
import type { StaffContext } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { RowsLimit } from '@/ui/components/RowsLimit';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { cell, Explain, head, numeric } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';

export const generateMetadata = localizedTitle('agent.metrics.nav.channels');

// "Показатели", подраздел "Каналы" (FR-MET-10; план M6, задача 8; веха C7, CH-19; решение 0275; решение 0305): откуда
// пришли обращения, обращения по каналам, отчёт по каналам связи со звонками и выгрузка отчёта. Отчёт видят все
// сотрудники, расходы приходят в ответе только администратору, поэтому столбец расходов строится по наличию поля.

export default async function MetricsChannelsPage({ searchParams }: PageProps<'/[locale]/agent/metrics/channels'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="channels" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <ChannelsContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

async function ChannelsContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const { view, invalid, input, periodQuery, empty } = await loadMetricsView(staff, query);
  // Показатели каналов (веха C7, CH-19): своё пустое состояние, от обращений периода не зависит (звонки, сообщения).
  const channelReport: ChannelReport = await getChannelReport(staff, input);
  const { t, format, locale, number, share, duration, bar } = await metricsText();
  const sourceName = (source: string) => (t.has(`metrics.sources.names.${source}`) ? t(`metrics.sources.names.${source}`) : source);
  // Сумма приходит из базы строкой с точкой: число с плавающей точкой из неё не делается, меняется только знак дроби.
  const money = (amount: string) => t('metrics.channelReport.usd', { amount: locale === 'en' ? amount : amount.replace('.', ',') });

  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} />
      {!empty && (
        <div className="grid grid-cols-1 gap-4">
          <Card className="overflow-x-auto" id="metrics-sources" data-block="sources">
            <CardHeader>
              <h2 className="text-base font-semibold">{t('metrics.sources.title')}</h2>
            </CardHeader>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t('metrics.sources.source')}</th>
                  <th scope="col" className={head}>{t('metrics.sources.count')}</th>
                  <th scope="col" className={head}>{t('metrics.sources.share')}</th>
                </tr>
              </thead>
              <RowsLimit showAll={t('metrics.showAllRows', { count: view.sources.length })}>
                {view.sources.map((row) => (
                  <tr key={row.source} className="border-b border-border last:border-b-0" data-source={row.source}>
                    <th scope="row" className={`${cell} text-start font-medium`}>{sourceName(row.source)}</th>
                    <td className={numeric}>{format.number(row.count)}</td>
                    <td className={numeric}>
                      <span className="flex items-center gap-2">
                        {bar(row.percent, t('metrics.sources.shareOf', { name: sourceName(row.source) }))}
                        {share(row.percent)}
                      </span>
                    </td>
                  </tr>
                ))}
              </RowsLimit>
            </table>
          </Card>

          {/* Каналы (FR-MET-10; план M6, задача 8): портал, виджет (Web и приложение вместе), почта, сотрудник. */}
          <Card className="overflow-x-auto" id="metrics-channels" data-block="channels">
            <CardHeader>
              <h2 className="text-base font-semibold">{t('metrics.channels.title')}</h2>
              <Explain label={t('metrics.explain')}>{t('metrics.channels.hint')}</Explain>
            </CardHeader>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t('metrics.channels.channel')}</th>
                  <th scope="col" className={head}>{t('metrics.breakdown.created')}</th>
                  <th scope="col" className={head}>{t('metrics.sources.share')}</th>
                  <th scope="col" className={head}>{t('metrics.breakdown.resolved')}</th>
                  <th scope="col" className={head}>{t('metrics.breakdown.firstResponse')}</th>
                  <th scope="col" className={head}>{t('metrics.breakdown.resolution')}</th>
                  <th scope="col" className={head}>{t('metrics.breakdown.csatAverage')}</th>
                </tr>
              </thead>
              <RowsLimit showAll={t('metrics.showAllRows', { count: view.channels.length })}>
                {view.channels.map((row) => (
                  <tr key={row.channel} className="border-b border-border last:border-b-0" data-channel={row.channel}>
                    <th scope="row" className={`${cell} text-start font-medium`}>{t(`metrics.channels.names.${row.channel}`)}</th>
                    <td className={numeric}>{format.number(row.count)}</td>
                    <td className={numeric}>
                      <span className="flex items-center gap-2">
                        {bar(row.percent, t('metrics.sources.shareOf', { name: t(`metrics.channels.names.${row.channel}`) }))}
                        {share(row.percent)}
                      </span>
                    </td>
                    <td className={numeric}>{format.number(row.resolved)}</td>
                    <td className={numeric}>{share(row.firstResponsePercent)}</td>
                    <td className={numeric}>{share(row.resolutionPercent)}</td>
                    <td className={numeric}>{number(row.csatAverage)}</td>
                  </tr>
                ))}
              </RowsLimit>
            </table>
          </Card>
        </div>
      )}

      {/* Показатели каналов (веха C7, CH-19; решение 0275). Столбец расходов есть, только когда расходы пришли в ответе. */}
      <Card className="overflow-x-auto" id="metrics-channel-report" data-block="channel-report">
        <CardHeader>
          <h2 className="text-base font-semibold">{t('metrics.channelReport.title')}</h2>
          <Explain label={t('metrics.explain')}>
            {t('metrics.channelReport.hint')} {t('metrics.channelReport.liveHint', { minutes: channelReport.liveSlaMinutes })}
          </Explain>
        </CardHeader>
        {channelReport.empty ? (
          // Заголовок пустого отчёта на уровень ниже заголовка карточки (проверка C7, И12).
          <EmptyState heading="h3" title={t('metrics.channelReport.empty.title')} text={t('metrics.channelReport.empty.text')} />
        ) : (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t('metrics.channelReport.channel')}</th>
                  <th scope="col" className={head}>{t('metrics.channelReport.messagesIn')}</th>
                  <th scope="col" className={head}>{t('metrics.channelReport.messagesOut')}</th>
                  <th scope="col" className={head}>{t('metrics.channelReport.tickets')}</th>
                  <th scope="col" className={head}>{t('metrics.channelReport.aiResolved')}</th>
                  <th scope="col" className={head}>{t('metrics.channelReport.firstResponse')}</th>
                  <th scope="col" className={head}>{t('metrics.channelReport.firstResponseTime')}</th>
                  {channelReport.costs && <th scope="col" className={head}>{t('metrics.channelReport.cost')}</th>}
                </tr>
              </thead>
              <tbody>
                {channelReport.rows.map((row) => (
                  <tr key={row.channel} className="border-b border-border last:border-b-0" data-channel-row={row.channel}>
                    <th scope="row" className={`${cell} text-start font-medium`}>{t(`metrics.channelReport.names.${row.channel}`)}</th>
                    <td className={numeric}>{format.number(row.messagesIn)}</td>
                    <td className={numeric}>{format.number(row.messagesOut)}</td>
                    <td className={numeric}>{format.number(row.tickets)}</td>
                    <td className={numeric}>{share(row.aiResolvedPercent)}</td>
                    <td className={numeric}>{share(row.firstResponse.percent)}</td>
                    <td className={numeric}>{duration(row.firstResponseMinutes)}</td>
                    {channelReport.costs && (
                      <td className={numeric} data-cost={row.channel}>
                        {row.channel === 'whatsapp' ? (
                          <>
                            {money(channelReport.costs.whatsapp.amountShort)}
                            <span className="block text-muted-foreground">{t('metrics.channelReport.paid', { count: channelReport.costs.whatsapp.messages })}</span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">{t('metrics.channelReport.free')}</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <CardContent className="flex flex-col gap-3 pt-4">
              {channelReport.capped && <p className="text-sm text-muted-foreground">{t('metrics.capped', { count: METRICS_ROW_CAP })}</p>}
              <h3 className="text-sm font-semibold">{t('metrics.channelReport.calls.title')}</h3>
              <dl className="grid grid-cols-2 gap-3 text-sm tablet:grid-cols-5" data-calls>
                {(['total', 'incoming', 'outgoing', 'missed'] as const).map((key) => (
                  <div key={key} className="flex flex-col gap-1" data-call-stat={key}>
                    <dt className="text-secondary-foreground">{t(`metrics.channelReport.calls.${key}`)}</dt>
                    <dd className="font-semibold tabular-nums">{format.number(channelReport.calls[key])}</dd>
                  </div>
                ))}
                <div className="flex flex-col gap-1" data-call-stat="callback">
                  <dt className="text-secondary-foreground">{t('metrics.channelReport.calls.callback')}</dt>
                  <dd className="font-semibold tabular-nums">{share(channelReport.calls.callback.percent)}</dd>
                  <dd className="text-muted-foreground">{t('metrics.overview.slaOf', { ok: channelReport.calls.callback.ok, total: channelReport.calls.callback.total })}</dd>
                </div>
              </dl>
              {channelReport.transcriptQuality.length > 0 && (
                <>
                  {/* Отметки качества расшифровки (VC1-2, решение 0442): годится ли сервис для языка. */}
                  <h3 className="text-sm font-semibold">{t('metrics.channelReport.transcriptQuality.title')}</h3>
                  <ul className="flex flex-col gap-1 text-sm" data-transcript-quality-stats>
                    {channelReport.transcriptQuality.map((row) => (
                      <li key={`${row.provider}-${row.language ?? ''}`}>
                        {t('metrics.channelReport.transcriptQuality.row', {
                          provider: row.provider,
                          language: row.language ? row.language.toUpperCase() : t('metrics.channelReport.transcriptQuality.noLanguage'),
                          good: row.good,
                          poor: row.poor,
                          percent: share(Math.round((row.poor * 100) / Math.max(1, row.good + row.poor))),
                        })}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {channelReport.costs && (
                <p className="text-sm text-muted-foreground" data-cost-hint>
                  {t('metrics.channelReport.costHint')}
                  {channelReport.costs.transcriptionSeconds > 0 && ` ${t('metrics.channelReport.transcription', { seconds: format.number(channelReport.costs.transcriptionSeconds) })}`}
                </p>
              )}
            </CardContent>
          </>
        )}
      </Card>

      {canSeeBreakdown(staff) && (
        <Card data-block="export">
          <CardHeader>
            <h2 className="text-base font-semibold">{t('metrics.export.title')}</h2>
            <p className="text-sm text-muted-foreground">{t('metrics.export.hint')}</p>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {/* Обычная ссылка, а не Link: предзагрузка ссылки не должна запускать выгрузку. */}
            <a href={`/${locale}/agent/metrics/export?report=${CHANNELS_REPORT}&${periodQuery}`} download className={buttonVariants({ variant: 'secondary', size: 'small' })} data-export={CHANNELS_REPORT}>
              {t(`metrics.export.${CHANNELS_REPORT}`)}
            </a>
          </CardContent>
        </Card>
      )}
    </>
  );
}
