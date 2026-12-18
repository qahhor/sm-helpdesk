import './flow-chart.css';
import { cn } from '@/ui/cn';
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
        {/* Потоковая выдача SVG создаёт скрытые элементы с запрещённым встроенным стилем. */}
        <div data-flow-chart="" className="flex h-32 min-w-0 grow border-y border-border">
          {flow.map((r) => (
            <div key={r.day} className="flex min-w-0 flex-1 justify-center"
              title={[label(r.day), ...series.map((key) => t(`metrics.overview.${key}`) + ' ' + format.number(r[key]))].join(' · ')}>
              {series.map((key) => (
                <progress key={key} value={r[key]} max={max}
                  className={cn('h-full w-1/3 max-w-10 appearance-none bg-transparent [&::-webkit-progress-bar]:bg-transparent',
                    key === 'created'
                      ? '[&::-moz-progress-bar]:bg-primary [&::-webkit-progress-value]:bg-primary'
                      : '[&::-moz-progress-bar]:bg-secondary-foreground [&::-webkit-progress-value]:bg-secondary-foreground')} />
              ))}
            </div>
          ))}
        </div>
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
