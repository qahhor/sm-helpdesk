import './flow-chart.css';
import { ChartColumn } from 'lucide-react';
import { FlowExplorer } from './FlowExplorer';
import { Table, Tr, Td, THead, Th } from '@/ui/components/DataTable';
import type { ServiceReview } from '@/modules/hdt/api/service-review';
import { metricsText } from './load';
import { cell, head } from './parts';

export async function FlowChart({ flow, unit }: Pick<ServiceReview, 'flow' | 'unit'>) {
  const { t, format, d } = await metricsText();
  const max = Math.max(1, ...flow.flatMap((r) => [r.created, r.finished]));
  const series = ['created', 'finished'] as const;
  const label = (day: string) => d.date(new Date(day), 'UTC');
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <ChartColumn aria-hidden className="size-4 text-link"/>{t('metrics.review.flow')}
      </h2>
      <FlowExplorer key={flow[0]?.day+':'+flow.at(-1)?.day+unit} maximum={format.number(max)}
        rows={flow.map(row=>({label:label(row.day),created:row.created,finished:row.finished,
          incoming:format.number(row.created),outgoing:format.number(row.finished)}))}
        labels={{created:t('metrics.overview.created'),finished:t('metrics.overview.finished'),unit:t('metrics.review.'+unit),
          select:t('metricDesk.select'),earlier:t('metricDesk.earlier'),later:t('metricDesk.later')}}/>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-link">{t('metrics.review.table')}</summary>
        <Table className="mt-2 w-full text-start">
          <THead><Tr><Th className={head}>{t(`metrics.review.${unit}`)}</Th>{series.map((s) => <Th key={s} className={head}>{t(`metrics.overview.${s}`)}</Th>)}</Tr></THead>
          <tbody>{flow.map((row) => <Tr key={row.day} className="border-t border-border">
            <Th scope="row" className={head}>{label(row.day)}</Th>{series.map((s) => <Td className={cell} key={s}>{format.number(row[s])}</Td>)}
          </Tr>)}</tbody>
        </Table>
      </details>
    </section>
  );
}
