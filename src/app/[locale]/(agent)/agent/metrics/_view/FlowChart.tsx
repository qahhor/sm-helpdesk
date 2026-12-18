import { Table, Tr, Td, THead, Th } from '@/ui/components/DataTable';
import type { ServiceReview } from '@/modules/hdt/api/service-review';
import { metricsText } from './load';
import { cell, head } from './parts';

export async function FlowChart({ flow, unit }: Pick<ServiceReview, 'flow' | 'unit'>) {
  const { t, format, d } = await metricsText();
  const max = Math.max(1, ...flow.flatMap((r) => [r.created, r.finished]));
  const width = 800 / flow.length;
  const series = ['created', 'finished'] as const;
  const label = (day: string) => d.date(new Date(day), 'UTC');
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('metrics.review.flow')}</h2>
        <div className="flex flex-wrap gap-3 text-sm">
          {series.map((s) => <span key={s} className="inline-flex items-center gap-2">
            <span className={s === 'created' ? 'size-3 rounded-control bg-primary' : 'size-3 rounded-control bg-secondary-foreground'} />
            {t(`metrics.overview.${s}`)}
          </span>)}
        </div>
      </div>
      <div className="flex gap-3 text-xs text-muted-foreground tabular-nums" aria-hidden="true">
        <div className="flex flex-col justify-between"><span>{format.number(max)}</span><span>{format.number(0)}</span></div>
        <svg className="h-32 min-w-0 grow border-y border-border" viewBox="0 0 800 120" preserveAspectRatio="none">
          <path d="M0 60H800" className="stroke-border" strokeDasharray="4 4" />
          {flow.map((r, i) => <g key={r.day}>
            <title>{[label(r.day), ...series.map((s) => t(`metrics.overview.${s}`) + ' ' + format.number(r[s]))].join(' · ')}</title>
            {series.map((s, j) => {
              const height = 120 * r[s] / max;
              const w = Math.min(width * 0.36, 40);
              return <rect key={s} x={width * (i + 0.5) + (j - 1) * w} y={120 - height} width={w * 0.93} height={height} rx={1}
                className={j ? 'fill-secondary-foreground' : 'fill-primary'} />;
            })}
          </g>)}
        </svg>
      </div>
      <div className="flex justify-between text-xs text-secondary-foreground">
        <span>{label(flow[0]!.day)}</span><span>{t(`metrics.review.${unit}`)}</span>
        <span>{flow.length > 1 && label(flow.at(-1)!.day)}</span>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-link">{t('metrics.review.table')}</summary>
        <Table className="mt-2 w-full text-start">
          <THead><Tr><Th className={head}>{t(`metrics.review.${unit}`)}</Th>{series.map((s) => <Th key={s} className={head}>{t(`metrics.overview.${s}`)}</Th>)}</Tr></THead>
          <tbody>{flow.map((row) => <Tr key={row.day} className="border-t border-border">
            <Th scope="row" className={head}>{row.day}</Th>{series.map((s) => <Td className={cell} key={s}>{format.number(row[s])}</Td>)}
          </Tr>)}</tbody>
        </Table>
      </details>
    </section>
  );
}
