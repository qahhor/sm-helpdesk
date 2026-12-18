import { getTranslations } from 'next-intl/server';
import type { MonthReport } from '@/modules/hdt/api/care-report';
import { Card } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { careText } from '../view';

type Data = NonNullable<MonthReport['warnings']>;
const note = 'text-sm text-secondary-foreground';

export async function WarningResults({
  data, month, ratio,
}: {
  data: Data;
  month: string;
  ratio: (n: number, total: number) => string;
}) {
  const [t, m, a, { d, t: care }] = await Promise.all([
    getTranslations('agent.careWarnings'),
    getTranslations('agent.careReport'),
    getTranslations('agent.careAnalysis'),
    careText(),
  ]);
  const { total, renewals, staff } = data;
  const dates = d.range(data.from, new Date(+data.until - 1), { timeZone: 'Asia/Tashkent' });
  const share = (kept: number, base: number) => base ? ratio(kept, base) : m('none');
  return (
    <Card id="risk" className="grid min-w-0 scroll-mt-header gap-4 p-4 wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t('title')}</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {(['month', 'prior'] as const).map((key) => key === data.window ? (
            <StatusLabel key={key} tone="blue">{t(key)}</StatusLabel>
          ) : (
            <TextLink key={key} href={month + '&warnings=' + key + '#risk'}>{t(key)}</TextLink>
          ))}
        </div>
      </div>
      <p className={note}>{t('window', { dates })}</p>
      {!data.cases ? (
        <p className="text-sm">{t('empty')}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 rounded-card bg-card-soft p-3 tabular-nums laptop:grid-cols-4">
            {([
              [t('base'), total.base],
              [m('kept'), total.retained],
              [m('lost'), total.lost],
              [t('rate'), share(total.retained, total.base)],
            ] as const).map(([label, value]) => (
              <div key={label}>
                <dt className={note}>{label}</dt>
                <dd className="mt-1 text-lg font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          {total.base > 0 && (
            <div className="grid gap-5 laptop:grid-cols-2">
              <section className="grid content-start gap-3">
                <h3 className="font-semibold">{t('contacts')}</h3>
                <div className="grid gap-1 rounded-card bg-card-soft p-3 text-sm tabular-nums">
                  <div className="flex flex-wrap justify-between gap-1">
                    <span className="font-medium">{a('reached')} · {data.withContact.base}</span>
                    {data.withContact.base > 0 && <strong>{share(data.withContact.retained, data.withContact.base)}</strong>}
                  </div>
                  <span>{t('outcomes', { kept: data.withContact.retained, lost: data.withContact.lost })}</span>
                </div>
                <dl className="grid gap-3 text-sm tabular-nums">
                  {(['onTime', 'late', 'withoutContact'] as const).map((key) => {
                    const row = data[key];
                    return (
                      <div key={key} className="grid gap-1">
                        <dt className="font-medium">{t(key)}</dt>
                        <dd className="flex flex-wrap justify-between gap-1">
                          <span>{t('outcomes', { kept: row.retained, lost: row.lost })}</span>
                          {row.base > 0 && <strong>{share(row.retained, row.base)}</strong>}
                        </dd>
                        {row.base > 0 && (
                          <svg aria-hidden="true" viewBox="0 0 100 1" preserveAspectRatio="none" className="h-2 w-full rounded-chip bg-border">
                            <rect className="fill-primary" width={100 * row.retained / row.base} height={1} />
                          </svg>
                        )}
                      </div>
                    );
                  })}
                </dl>
                <p className={note}>{t('contactHint')}</p>
              </section>
              <section className="grid content-start gap-3">
                <h3 className="font-semibold">{m('renewal')}</h3>
                {!renewals ? <p className={note}>{m('noRenewal')}</p> : (
                  <>
                    {(['renewals', 'beforeDue'] as const).map((key) => {
                      const row = data[key];
                      if (!row) return null;
                      return (
                        <div key={key} className="grid gap-1 border-b border-border pb-3 text-sm tabular-nums">
                          <div className="flex flex-wrap items-baseline justify-between gap-1">
                            <h4 className="font-medium">{t(key)} · {row.due}</h4>
                            {row.due > 0 && !row.pending && <strong>{share(row.renewed, row.due)}</strong>}
                          </div>
                          <p>{t('results', { yes: row.renewed, no: row.notRenewed, pending: row.pending })}</p>
                        </div>
                      );
                    })}
                    <p className={note}>{t('dueHint')} {renewals.pending > 0 && m('incompleteRenewal')}</p>
                  </>
                )}
              </section>
            </div>
          )}
          <p className={note}>{t('coverage', { cases: data.cases, missing: data.missing, excluded: data.notInBase })}</p>
          {total.base > 0 && (
            <details className="border-t border-border pt-2">
              <summary className="min-h-control cursor-pointer py-2 text-sm font-medium text-link">
                {t('team')} · {staff.length}
              </summary>
              <div className="grid gap-3 text-sm">
                <p className={note}>{t('staffHint')}</p>
                {staff.map((s, i) => (
                  <div key={i} className="grid gap-2 rounded-card bg-card-soft p-3">
                    <h4 className="font-semibold">{s.name ?? care('former')}</h4>
                    <dl className="grid grid-cols-2 gap-3 tabular-nums laptop:grid-cols-5">
                      {([
                        [t('timely'), share(s.contacts - s.lateContacts, s.contacts)],
                        [a('lateCalls'), s.lateContacts],
                        [m('attempts'), s.attempts],
                        [t('checked'), share(s.checked - s.lateReviews, s.checked)],
                        [m('verified'), s.confirmed],
                      ] as const).map(([label, value]) => (
                        <div key={label}>
                          <dt className={note}>{label}</dt>
                          <dd className="font-semibold">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </Card>
  );
}
