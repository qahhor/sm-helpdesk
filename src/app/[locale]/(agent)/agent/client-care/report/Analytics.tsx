import { getTranslations } from 'next-intl/server';
import type { MonthReport } from '@/modules/hdt/api/care-report';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { careText, root } from '../view';
import { delayText } from './delay-text';

const note = 'text-sm text-secondary-foreground';
const title = 'text-base font-semibold';
const box = 'grid min-w-0 content-start gap-4 p-4';
type Rate = (n: number, total: number) => string;

export async function Reasons({
  rows,
  total,
  month,
  ratio,
}: {
  rows: MonthReport['reasons'];
  total: number;
  month: string;
  ratio: Rate;
}) {
  const [a, m, c] = await Promise.all([
    getTranslations('agent.careAnalysis'),
    getTranslations('agent.careReport'),
    getTranslations('agent.clientCare'),
  ]);
  return (
    <Card className={box}>
      <h2 className={title}>{m('reasons')}</h2>
      {!total ? (
        <p>{m('lost')} · 0</p>
      ) : (
        <>
          <ul className="grid gap-4 text-sm tabular-nums">
            {rows.map((r) => (
              <li key={r.reason} className="grid gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <TextLink className="font-semibold" href={month + '&loss=all&reason=' + r.reason}>
                    {c(r.reason)}
                  </TextLink>
                  <strong>{ratio(r.count, total)}</strong>
                </div>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 100 1"
                  preserveAspectRatio="none"
                  className="h-2 w-full rounded-chip bg-border"
                >
                  <rect className="fill-primary" width={(100 * r.count) / total} height={1} />
                </svg>
                {r.linked ? (
                  <dl className="grid grid-cols-2 gap-2 tablet:grid-cols-4">
                    {(['linked', 'reached', 'lateContacts', 'lateReviews'] as const).map((key) => (
                      <div key={key} className="row-span-2 grid grid-rows-subgrid">
                        <dt className={note}>{a(key === 'lateReviews' ? 'reviewBreaches' : key)}</dt>
                        <dd className="mt-1 font-semibold">{r[key]}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className={note}>{a('noLink')}</p>
                )}
              </li>
            ))}
          </ul>
          <p className={note}>{a('reasonHint')}</p>
        </>
      )}
    </Card>
  );
}

export async function DelaySummary({ team, month }: { team: MonthReport['team']; month: string }) {
  const a = await getTranslations('agent.careAnalysis');
  const count = team.lateContacts + team.missedContacts + team.lateReviews + team.missedReviews;
  return (
    <div className="grid gap-3 rounded-card bg-card-soft p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {a('delays')} · {count}
        </h3>
        {!!count && <TextLink href={month + '&delays=all'}>{a('explore')}</TextLink>}
      </div>
      <dl className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
        {(['lateContacts', 'missedContacts', 'lateReviews', 'missedReviews'] as const).map((key) => (
          <div key={key} className="row-span-2 grid grid-rows-subgrid">
            <dt className={note}>{a(key === 'lateContacts' ? 'lateCalls' : key)}</dt>
            <dd className="mt-1 text-base font-semibold tabular-nums">{team[key]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export async function Delays({
  data,
  month,
  period,
  revision,
}: {
  data: NonNullable<MonthReport['delays']>;
  month: string;
  period: string;
  revision?: number;
}) {
  const [a, m, l, { t: c, d, agent }] = await Promise.all([
    getTranslations('agent.careAnalysis'),
    getTranslations('agent.careReport'),
    getTranslations('agent.careLoss'),
    careText(),
  ]);
  const list = month + '&delays=';
  const here = list + data.stage + '&page=';
  return (
    <div className="grid min-w-0 gap-4 wrap-anywhere">
      <PageHeader
        title={a('detail')}
        breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[{ href: root, label: c('title') }, { href: month, label: m('report') }, { label: a('detail') }]}
        action={
          <TextLink href={month} variant="standalone">
            {m('report')}
          </TextLink>
        }
        meta={
          <span>
            {period}
            {revision && ' · ' + m('version') + ' ' + revision}
          </span>
        }
      />
      <Card className={box}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={title}>
            {a('delays')} · {data.total}
          </h2>
          <nav aria-label={a('stage')} className="flex flex-wrap items-center gap-4 text-sm">
            {(['all', 'contact', 'review'] as const).map((stage) =>
              stage === data.stage ? (
                <strong key={stage} aria-current="page">
                  {a(stage)}
                </strong>
              ) : (
                <TextLink key={stage} href={list + stage}>
                  {a(stage)}
                </TextLink>
              ),
            )}
          </nav>
        </div>
        <p className={note}>{a('detailHint')}</p>
        {data.hidden > 0 && <Alert>{a('hidden', { n: data.hidden })}</Alert>}
        {!data.total && <p>{a('empty')}</p>}
        <ul className="divide-y divide-border text-sm">
          {data.rows.map((r) => (
            <li
              key={r.caseId + r.stage + r.due.toISOString()}
              className="grid gap-3 py-4 tablet:grid-cols-2 laptop:grid-cols-4"
            >
              <div className="grid content-start justify-items-start gap-1">
                <TextLink href={root + '/' + r.caseId} className="font-semibold">
                  {r.branch}
                </TextLink>
                {r.lossId && (
                  <span>
                    <TextLink href={month + '&loss=' + r.lossId}>{r.code}</TextLink> · {r.reason && c(r.reason)}
                  </span>
                )}
              </div>
              <div className="grid content-start justify-items-start gap-1">
                <strong>{r.stage === 'contact' ? m('first') : l('review')}</strong>
                <StatusLabel tone="danger">
                  {r.stage === 'contact'
                    ? l('delay', { delay: delayText(r.minutes, l) })
                    : r.days
                      ? l('daysLate', { n: r.days })
                      : l('missed')}
                </StatusLabel>
              </div>
              <div className="grid content-start gap-1 tabular-nums">
                <span>
                  {l('scheduled')} · {d.dateTime(r.due)}
                </span>
                <span>{r.actual ? l('checked') + ' · ' + d.dateTime(r.actual) : a('missing')}</span>
              </div>
              <div className="grid content-start gap-1">
                <span className={note}>{a('performed')}</span>
                <span>{r.actual ? (r.actor ?? c('former')) : a('noAction')}</span>
              </div>
            </li>
          ))}
        </ul>
        {(data.page > 1 || data.more) && (
          <nav className="flex flex-wrap justify-between gap-3 text-sm">
            {data.page > 1 && <TextLink href={here + (data.page - 1)}>{l('previous')}</TextLink>}
            <span>{l('page', { n: data.page })}</span>
            {data.more && <TextLink href={here + (data.page + 1)}>{l('more')}</TextLink>}
          </nav>
        )}
      </Card>
    </div>
  );
}
