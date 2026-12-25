import { getLocale, getTranslations } from 'next-intl/server';
import { formatDecimal, formatPercent, type NumberInput } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { renewalInterval, type preventionDesk, type warningQuality } from '@/modules/hdt/api/care-prevention';
import { Card } from '@/ui/components/card';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { careText, root } from '../view';

type Months = Awaited<ReturnType<typeof preventionDesk>>['months'];
type Quality = Awaited<ReturnType<typeof warningQuality>>;
export async function Trends({ months, selected, quality, canExport }: {
  canExport: boolean; months: Months; selected?: Months[number]; quality: Quality;
}) {
  const { t } = await careText();
  const m = await getTranslations('agent.careReport');
  const locale = (await getLocale()) as Locale;
  const percent = (share: number) => formatPercent(share, locale);
  const rate = (n: number, d: number) => d ? percent(n / d) + ' · ' + n + ' / ' + d : t('missing');
  const validation = quality?.validation;
  const test = quality?.observed;
  const money = (sum: NumberInput) => formatDecimal(sum, locale, { min: 2, max: 2 });
  const metric = (value: number) => formatDecimal(value, locale, { max: 4 });
  return <section className="grid min-w-0 scroll-mt-header gap-3" id="trends">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold">{t('dynamics')}</h2>
      {!!months.length && !canExport && <p className="text-sm">{t('stale')}</p>}
      {!!months.length && canExport && <form method="post" action="/api/agent/care-trend">
        <SubmitButton variant="secondary">{t('exportTrend')}</SubmitButton>
      </form>}
    </div>
    {!months.length && <Card className="p-4">{m('empty')}</Card>}
    {!!months.length && <Card className="divide-y divide-border px-4">
      {months.map(({ period, revision, totals, amounts }) => <div key={period} className="grid min-w-0 gap-2 py-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TextLink href={root + '/prevention?period=' + period + '#trends'}
            className="font-semibold" aria-current={selected?.period === period ? 'page' : undefined}>{period}</TextLink>
          <span className="font-semibold tabular-nums">{m('churn')} · {rate(totals.lost, totals.paidOpen)}</span>
          <TextLink href={root + '/report?period=' + period + '&version=' + revision}>{m('report')}</TextLink>
        </div>
        {!!totals.paidOpen && <progress aria-label={m('churn') + ' ' + period} className="h-2 w-full accent-destructive" value={totals.lost} max={totals.paidOpen} />}
        {amounts && <p className="wrap-anywhere">{t('amounts')} · {Object.entries(amounts).map(([ccy, value]) => money(value) + ' ' + ccy).join(' · ')}</p>}
      </div>)}
    </Card>}
    {quality && selected && <Card className="grid min-w-0 gap-4 p-4 text-sm">
      <h3 className="font-semibold">{t('segments')} · {selected.period}</h3>
      <p className="text-secondary-foreground">{t('categoryNow')}</p>
      <div className="grid gap-2 tablet:grid-cols-2">
        {[...quality.groups].map(([key, item]) => <p key={key} className="rounded-control bg-card-soft p-3">
          {key === 'mixed' || key === 'notLinked' || key === 'noCategory' ? t(key) : t('category') + ' ' + key} · {rate(item.lost,item.base)}
        </p>)}
      </div>
      <h3 className="font-semibold">{t('quality')} · {selected.period}</h3>
      <p>{t('qualityHint')}</p>
      <p>{m('linkedOpen')} · {rate(quality.base.linkedOpen, quality.base.paidOpen)}</p>
      <p>{t('outsideScope')} · {quality.base.paidOpen - quality.base.linkedOpen}</p>
      {quality.verified && test ? <>
        <p>{t('precision')} · {rate(test.hits, test.warned)}</p>
        <p>{t('coverage')} · {rate(test.hits, test.lost)}</p>
        <p>{t('falseWarnings')} · {test.warned - test.hits}</p>
        <p>{t('missed')} · {test.lost - test.hits}</p>
      </> : <p className="text-secondary-foreground">{t('unavailable')}</p>}
      <h3 className="font-semibold">{t('conversationTitle')}</h3>
      <div className="grid gap-2 tablet:grid-cols-2">
        {([['reachedGroup',quality.withContact],['silentGroup',quality.withoutContact]] as const).map(([name, g]) =>
          <div className="rounded-control bg-card-soft p-3" key={name}><p>{t(name)}</p>
            <p className="mt-1 text-base font-semibold tabular-nums">{rate(g.retained,g.base)}</p></div>)}
      </div>
      {!!quality.byDue?.length && <details>
        <summary className="cursor-pointer font-semibold text-link">{t('dueGroups')}</summary>
        <p className="my-2 text-secondary-foreground">{t('intervalHint')}</p>
        {quality.byDue.map((bucket) => <div key={bucket.from} className="grid gap-2 border-t border-border py-3">
          <h4 className="font-semibold">{t('dueDays')} · {bucket.from} - {bucket.to}</h4>
          {(['early','other'] as const).map((k) => {
            const g = bucket[k];
            const interval = renewalInterval(g);
            return <p key={k}>{k === 'early' ? t('calledEarly') : t('noEarly')} · {interval
              ? rate(g.renewed,g.due) + ' (' + percent(interval.low) + ' - ' + percent(interval.high) + ')'
              : g.pending ? t('waitingDecision') + ' · ' + g.pending + ' / ' + g.due : t('missing')}</p>;
          })}
        </div>)}
      </details>}
      <p className="text-secondary-foreground">{t('causal')}</p>
      <details className="border-t border-border pt-3">
        <summary className="cursor-pointer font-semibold text-link">{t('validation')}</summary>
        <div className="mt-2 grid gap-2">
          <p>{t('forecast')}</p><p>{t('validationHint')}</p>
          {!validation ? <p>{t('tooFew')}</p> : <>
            <p>{validation.start} - {validation.end} · {t('sample')} · {validation.training} / {validation.validation}</p>
            <p>{t('errorRate')} · {metric(validation.error)} / {metric(validation.baseline)}</p>
            <p>{t('calibration')} · {percent(validation.deviation)}</p>
            <p className="font-semibold">{validation.passed ? t('testPassed') : t('testFailed')}</p>
          </>}
        </div>
      </details>
    </Card>}
  </section>;
}
