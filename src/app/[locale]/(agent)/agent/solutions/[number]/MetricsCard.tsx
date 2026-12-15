import { getFormatter, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { ArticleMetrics, MetricPeriod } from '@/modules/hdk/api/article-metrics';
import { Card } from '@/ui/components/card';
import { cn } from '@/ui/cn';
import { SectionTitle } from '@/ui/components/typography';

// Карточка показателей статьи у сотрудника (веха K8, KB-53; план K8-2, решение 7): период 7, 30, 90 дней или всё
// время ссылками (?period=), по умолчанию 30. Числа считает модуль hdk (articleMetrics); без уровня 2 в пространстве
// статьи вместо чисел пояснение. Только чтение.

const PERIODS = ['7', '30', '90', 'all'] as const;

export async function MetricsCard({ number, locale, period, metrics }: { number: number; locale: string; period: MetricPeriod; metrics: ArticleMetrics | null }) {
  const m = await getTranslations('agent.kb.metrics');
  const format = await getFormatter();
  const current = period === null ? 'all' : String(period);
  const n = (value: number) => format.number(value);
  const rows: { label: string; value: string; hint?: string }[] = metrics
    ? [
        { label: m('views'), value: n(metrics.views) },
        { label: m('ratings'), value: m('ratingsValue', { up: n(metrics.ratingsUp), down: n(metrics.ratingsDown) }) },
        { label: m('shown'), value: n(metrics.shown) },
        { label: m('helpedInSuggest'), value: n(metrics.helpedInSuggest) },
        { label: m('ticketsAfterReading'), value: n(metrics.ticketsAfterReading), hint: m('ticketsAfterReadingHint') },
        { label: m('ai'), value: m('aiValue', { total: n(metrics.aiFirstLine + metrics.aiAnswers), firstLine: n(metrics.aiFirstLine), answers: n(metrics.aiAnswers) }) },
      ]
    : [];
  return (
    <section aria-labelledby="article-metrics-title" className="flex flex-col gap-3" data-testid="article-metrics" data-period={current}>
      <SectionTitle id="article-metrics-title">
        {m('title')}
      </SectionTitle>
      <Card className="flex flex-col gap-3 p-4">
        {metrics && (
          <nav aria-label={m('period')}>
            <ul className="flex flex-wrap gap-2 text-sm">
              {PERIODS.map((value) => (
                <li key={value}>
                  {/* Карточка стоит низко на странице: переход по периоду не прокручивает к началу. */}
                  <Link
                    href={`/agent/solutions/${number}?locale=${locale}&period=${value}`}
                    scroll={false}
                    aria-current={value === current ? 'page' : undefined}
                    className={cn('inline-flex min-h-control-small items-center rounded-control border px-3 text-link underline-offset-2 hover:underline', value === current ? 'border-primary font-semibold' : 'border-border bg-card')}
                  >
                    {m(`periods.${value}`)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {metrics ? (
          <dl className="grid gap-x-6 gap-y-2 text-sm tablet:grid-cols-2">
            {rows.map((row) => (
              <div key={row.label} className="flex flex-col gap-1">
                <dt className="text-secondary-foreground">{row.label}</dt>
                <dd className="font-semibold tabular-nums">{row.value}</dd>
                {row.hint && <dd className="text-xs text-secondary-foreground">{row.hint}</dd>}
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-secondary-foreground">{m('noRights')}</p>
        )}
        {metrics && <p className="text-xs text-secondary-foreground">{m('allLocales')}</p>}
        {metrics && period === null && <p className="text-xs text-secondary-foreground">{m('allTimeHint')}</p>}
      </Card>
    </section>
  );
}
