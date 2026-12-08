import { localizedTitle } from '@/i18n/page-metadata';
import { Suspense } from 'react';
import { assistantRunStats } from '@/modules/hda/api/metrics';
import { getAssistantMetrics } from '@/modules/hdt/api/metrics';
import type { StaffContext } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { AiStaffBlock } from '../AiStaffBlock';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { cell, Explain, head, numeric, Stat } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';

export const generateMetadata = localizedTitle('agent.metrics.nav.ai');

// "Показатели", подраздел "AI и Тез" (FR-MET-06, FR-AI-18, FR-MET-11; план M5b, задача 10; волна 9; решение 0305):
// работа AI-помощника по обращениям периода и журналу вызовов, причины передачи сотруднику, работа AI-сотрудника.

export default async function MetricsAiPage({ searchParams }: PageProps<'/[locale]/agent/metrics/ai'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="ai" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <AiContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

async function AiContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const { view, invalid, input, empty } = await loadMetricsView(staff, query);
  const [assistant, runs] = await Promise.all([getAssistantMetrics(staff, input), assistantRunStats(staff, { from: view.period.from, to: view.period.to })]);
  const { t, format, none, number, share } = await metricsText();
  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} />
      {/* Пустой период: показателей помощника тоже нет, как и остальных чисел периода. */}
      {!empty && (
        <section aria-labelledby="metrics-assistant" className="flex flex-col gap-3" data-block="assistant">
          <h2 id="metrics-assistant" className="text-base font-semibold">
            {t('metrics.assistant.title')}
          </h2>
          <dl className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-3">
            <Stat id="ai-resolved" label={t('metrics.assistant.resolved')} value={share(assistant.resolvedByAiPercent)} quiet={assistant.resolvedByAiPercent === null}>
              {t('metrics.assistant.resolvedOf', { resolved: assistant.resolvedByAi, handled: assistant.handled })}
            </Stat>
            <Stat
              id="ai-first-reply"
              label={t('metrics.assistant.firstReply')}
              value={assistant.firstReply.averageSeconds === null ? none : t('metrics.assistant.seconds', { value: Math.round(assistant.firstReply.averageSeconds) })}
              quiet={assistant.firstReply.averageSeconds === null}
            >
              {assistant.firstReply.medianSeconds !== null && t('metrics.assistant.median', { value: Math.round(assistant.firstReply.medianSeconds) })}
            </Stat>
            <Stat id="ai-csat" label={t('metrics.assistant.csat')} value={number(assistant.csat.average)} quiet={assistant.csat.average === null}>
              {t('metrics.assistant.csatCount', { count: assistant.csat.count })}
            </Stat>
            <Stat id="ai-reopened" label={t('metrics.assistant.reopened')} value={format.number(assistant.reopenedAfterHelped)} />
            <Stat id="ai-flagged" label={t('metrics.assistant.flagged')} value={share(runs.flaggedPercent)} quiet={runs.flaggedPercent === null}>
              {t('metrics.assistant.flaggedOf', { flagged: runs.flagged, answers: runs.answers })}
            </Stat>
            <Stat id="ai-spend" label={t('metrics.assistant.spend')} value={format.number(runs.spentMonthUsd, { style: 'currency', currency: 'USD' })} />
          </dl>
          <Card className="overflow-x-auto" data-block="handoffs">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('metrics.assistant.handoffs')}</caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t('metrics.assistant.handoffs')}</th>
                  <th scope="col" className={head}>{t('metrics.assistant.count')}</th>
                </tr>
              </thead>
              <tbody>
                {assistant.handoffs.length === 0 ? (
                  <tr>
                    <td className={cell} colSpan={2}>
                      {none}
                    </td>
                  </tr>
                ) : (
                  assistant.handoffs.map((row) => (
                    <tr key={row.reason} className="border-b border-border last:border-b-0" data-handoff={row.reason}>
                      <th scope="row" className={`${cell} text-start font-medium`}>
                        {t.has(`ticket.aiReasons.${row.reason}`) ? t(`ticket.aiReasons.${row.reason}`) : row.reason}
                      </th>
                      <td className={numeric}>{format.number(row.count)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
          <Explain label={t('metrics.explain')}>{t('metrics.assistant.hint')}</Explain>
        </section>
      )}

      {/* Работа AI-сотрудника за период (волна 9, FR-MET-11). */}
      <AiStaffBlock staff={staff} from={view.period.from} to={view.period.to} />
    </>
  );
}
