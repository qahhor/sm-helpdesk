import { getTranslations } from 'next-intl/server';
import type { LossReport } from '@/modules/hdt/api/care-losses';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { careText, root } from '../view';
import { delayText } from './delay-text';

const note = 'text-sm text-secondary-foreground';
const heading = 'text-base font-semibold';
const panel = 'grid min-w-0 content-start gap-3 p-4';
type Item = LossReport['items'][number];

export async function Losses({ report }: { report: LossReport }) {
  const [t, m, { t: c, agent, d }] = await Promise.all([
    getTranslations('agent.careLoss'),
    getTranslations('agent.careReport'),
    careText(),
  ]);
  const { period, revision, current, detail, page, items } = report;
  const month = root + '/report?period=' + period + '&version=' + revision;
  const filter = report.reason ? '&reason=' + report.reason : '';
  const list = month + '&loss=all' + filter + '&page=';
  const payer = (i: Item) => i.code ?? i.names[0] ?? t('withoutCode');
  const names = (i: Item) => i.names.filter(Boolean).join(', ');
  const renewal = (i: Item) => (i.renewal ? m(i.renewal === 'not_renewed' ? 'notRenewed' : i.renewal) : t('absent'));
  const duration = (minutes: number) => delayText(minutes, t);
  const date = (at: Date | null) => (at ? d.dateTime(at) : m('none'));
  const entry = detail?.item;
  const title = entry ? payer(entry) : t('title');
  return (
    <div className="flex min-w-0 flex-col gap-4 wrap-anywhere">
      <PageHeader
        title={title}
        breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[
          { href: root, label: c('title') },
          { href: month, label: m('report') },
          ...(detail ? [{ label: t('title'), href: list + page }] : []),
          { label: title },
        ]}
        meta={
          <>
            <StatusLabel tone={current ? 'blue' : 'gray'}>
              {m(current ? 'current' : 'replaced')} · {m('version')} {revision}
            </StatusLabel>
            <span>
              {period} · {m('asOf')} {report.asOf}
            </span>
          </>
        }
        action={
          <TextLink href={detail ? list + page : month} variant="standalone">
            {detail ? t('back') : m('report')}
          </TextLink>
        }
      />
      {report.legacy && <Alert>{t('legacy', { n: report.unavailable })}</Alert>}
      {!detail ? (
        <Card className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={heading}>
              {m('lost')} · {report.total}
              {report.reason && ' · ' + c(report.reason)}
            </h2>
            {report.reason && (
              <TextLink className="text-sm" href={month + '&loss=all'}>
                {t('title')}
              </TextLink>
            )}
            <p className={note}>{t('one')}</p>
          </div>
          <ul className="divide-y divide-border border-t border-border">
            {items.map((i) => (
              <li key={i.id} className="grid items-start gap-3 py-4 text-sm tablet:grid-cols-2 laptop:grid-cols-4">
                <div className="grid min-w-0 gap-1">
                  <TextLink
                    className="w-fit max-w-full font-semibold"
                    href={month + '&loss=' + i.id + filter + '&page=' + page}
                  >
                    {payer(i)}
                  </TextLink>
                  {i.code && i.names.length > 0 && (
                    <span className={note}>
                      {i.names.slice(0, 3).filter(Boolean).join(', ')}
                      {i.names.length > 3 ? '…' : ''}
                    </span>
                  )}
                </div>
                <div className="grid gap-1">
                  <span className={note}>{t('registry')}</span>
                  <strong>{c(i.reason)}</strong>
                </div>
                <div className="grid gap-1">
                  <span className={note}>{t('renewal')}</span>
                  <span>
                    {i.dueOn && i.dueOn + ' · '}
                    {renewal(i)}
                  </span>
                </div>
                <div className="grid justify-items-start gap-1">
                  <span className={note}>{t('link')}</span>
                  <StatusLabel tone={i.branches ? 'blue' : 'gray'}>
                    {i.branches ? t('branches', { n: i.branches }) : t(i.scope)}
                  </StatusLabel>
                </div>
              </li>
            ))}
          </ul>
          {report.total === 0 && <p>{t('empty')}</p>}
          {(page > 1 || report.more) && (
            <nav className="flex flex-wrap justify-between gap-3 text-sm">
              {page > 1 && <TextLink href={list + (page - 1)}>{t('previous')}</TextLink>}
              <span>{t('page', { n: page })}</span>
              {report.more && <TextLink href={list + (page + 1)}>{t('more')}</TextLink>}
            </nav>
          )}
        </Card>
      ) : (
        <>
          <Card className={panel}>
            <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4">
              {[
                [t('registry'), c(detail.item.reason)],
                [t('renewal'), renewal(detail.item)],
                [t('due'), detail.item.dueOn ?? m('none')],
                [t('link'), names(detail.item) || t(detail.item.scope)],
              ].map(([key, value]) => (
                <div key={key} className="grid content-start gap-1">
                  <span className={note}>{key}</span>
                  <strong className={heading}>{value}</strong>
                </div>
              ))}
            </div>
            <p className={note}>{t('basis')}</p>
          </Card>
          {detail.hidden > 0 && <Alert>{t('hidden', { n: detail.hidden })}</Alert>}
          {!detail.item.branches ? (
            <Alert>{t('unlinked')}</Alert>
          ) : detail.cases.length === 0 && detail.hidden < detail.item.branches ? (
            <Alert>{t('noCases')}</Alert>
          ) : null}
          {detail.cases.length > 0 && (
            <div className="grid gap-1">
              <h2 className={heading}>
                {t('history')} · {detail.cases.length}
              </h2>
              <p className={note}>{t('historyHint')}</p>
            </div>
          )}
          {detail.cases.map((row) => {
            const first = row.contact;
            return (
              <Card key={row.id} className={panel}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className={heading}>{row.branch}</h3>
                    <StatusLabel tone={row.outcome === 'confirmed' ? 'green' : 'gray'}>
                      {c(row.outcome ?? row.status)}
                    </StatusLabel>
                    {row.earlier && <StatusLabel tone="gray">{t('earlier')}</StatusLabel>}
                  </div>
                  <TextLink href={root + '/' + row.id} variant="standalone" className="text-sm">
                    {t('open')}
                  </TextLink>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <span>
                    {c('detected')} · {date(row.detectedOn)}
                  </span>
                  <span>
                    {t('talkReason')} · <b>{row.reason ? c(row.reason) : m('none')}</b>
                  </span>
                </div>
                {row.conflict && <Alert>{t('conflict')}</Alert>}
                <div className="grid gap-4 border-t border-border pt-4 laptop:grid-cols-2">
                  <div className="grid content-start gap-3 text-sm">
                    <h4 className="font-semibold">{t('deadlines')}</h4>
                    <div className="grid gap-2 rounded-card bg-muted p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <b>{m('first')}</b>
                        <StatusLabel tone={first.late ? 'danger' : first.actual ? 'green' : 'gray'}>
                          {first.late ? t('delay', { delay: duration(first.late) }) : t(first.state)}
                        </StatusLabel>
                      </div>
                      <span>
                        {c('contactDue')} · {date(first.due)}
                      </span>
                      <span>
                        {first.actual
                          ? date(first.actual) + ' · ' + t('elapsed', { delay: duration(first.elapsed!) })
                          : t('noContact')}
                      </span>
                    </div>
                    {row.reviews.map((v, i) => (
                      <div key={i} className="grid gap-2 rounded-card bg-muted p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <b>
                            {t('review')} {row.reviews.length > 1 ? i + 1 : ''}
                          </b>
                          <StatusLabel
                            tone={
                              v.state === 'missed' || v.state === 'late' || v.state === 'overdue'
                                ? 'danger'
                                : v.actual
                                  ? 'green'
                                  : 'gray'
                            }
                          >
                            {v.state === 'late' || v.state === 'overdue' ? t('daysLate', { n: v.days }) : t(v.state)}
                          </StatusLabel>
                        </div>
                        <span>
                          {t('scheduled')} · {date(v.due)}
                        </span>
                        {v.actual && (
                          <span>
                            {t('checked')} · {date(v.actual)}
                          </span>
                        )}
                      </div>
                    ))}
                    {!row.reviews.length && <p className={note}>{t('noReview')}</p>}
                  </div>
                  <div className="grid min-w-0 content-start gap-3 text-sm">
                    <h4 className="font-semibold">{t('actions')}</h4>
                    <ol className="ms-2 border-s border-border">
                      {row.events.map((e) => (
                        <li key={e.id} className="relative grid gap-1 pb-4 ps-4 last:pb-0">
                          <span aria-hidden className="absolute -start-1 top-1.5 size-2 rounded-chip bg-primary" />
                          <div className="flex flex-wrap items-center gap-2">
                            <strong>{c('event_' + e.kind)}</strong>
                            {e.channel && <StatusLabel tone="blue">{c(e.channel)}</StatusLabel>}
                            {e.after && <StatusLabel tone="gray">{t('after')}</StatusLabel>}
                          </div>
                          <span>
                            {date(e.on)} · {e.system ? c('system') : (e.actor ?? c('former'))}
                          </span>
                          {e.assigned && (
                            <span className={note}>
                              {c('owner')} · {e.assigned}
                            </span>
                          )}
                          {e.nextOn && (
                            <span className={note}>
                              {c('next')} · {date(e.nextOn)}
                            </span>
                          )}
                        </li>
                      ))}
                    </ol>
                    {!row.events.length && <p>{m('none')}</p>}
                  </div>
                </div>
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}
