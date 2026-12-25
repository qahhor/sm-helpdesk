import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDecimal } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { monthReport, isHdtError, previousMonth } from '@/modules/hdt/api/care-report';
import { lossReport } from '@/modules/hdt/api/care-losses';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Card } from '@/ui/components/card';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { careText, root } from '../view';
import { importLabels, type Labels } from './labels';
import { MonthImport } from './MonthImport';
import { Losses } from './Losses';
import { Delays, DelaySummary, Reasons } from './Analytics';
import { WarningResults } from './WarningResults';

export const generateMetadata = localizedTitle('agent.careReport.title');

function Figures({ items }: { items: [string, string | number][] }) {
  return (
    <dl className="grid gap-3 text-sm tabular-nums">
      {items.map(([key, value]) => (
        <div
          key={key}
          className="flex flex-wrap items-baseline justify-between gap-1 border-b border-border pb-2 last:border-none last:pb-0"
        >
          <dt className="text-secondary-foreground">{key}</dt>
          <dd className="font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function ReportPage({ searchParams }: PageProps<'/[locale]/agent/client-care/report'>) {
  const ctx = await requireStaffActor();
  const params = await searchParams;
  const period = firstParam(params.period) || previousMonth();
  const version = firstParam(params.version);
  const loss = firstParam(params.loss);
  const delays = firstParam(params.delays);
  const page = Number(firstParam(params.page) ?? '1');
  if (loss && delays) notFound();
  if (loss) {
    const data = await lossReport(ctx, {
      period,
      revision: Number(version),
      id: loss === 'all' ? undefined : loss,
      page,
      reason: firstParam(params.reason),
    }).catch((e) => {
      if (isHdtError(e)) notFound();
      throw e;
    });
    return <Losses report={data} />;
  }
  const report = await monthReport(
    ctx,
    period,
    version ? Number(version) : undefined,
    delays ? { stage: delays, page } : undefined,
    firstParam(params.warnings),
  ).catch((e) => {
    if (isHdtError(e)) notFound();
    throw e;
  });
  const { current, versions, team, staff, portfolio } = report;
  const totals = current?.totals;
  const renewal = totals?.renewal;
  const t = await getTranslations('agent.careReport');
  const a = await getTranslations('agent.careAnalysis');
  const losses = await getTranslations('agent.careLoss');
  const { t: care, agent, d } = await careText();
  const locale = (await getLocale()) as Locale;
  const ratio = (n: number, den: number) => (den ? formatDecimal((100 * n) / den, locale, { min: 1, max: 1 }) + '% · ' + n + ' / ' + den : t('none'));
  const active = current?.revision === versions[0]?.revision;
  const base = root + '/report?period=' + period;
  const month = base + (current ? '&version=' + current.revision : '');
  if (report.delays) return <Delays data={report.delays} month={month} period={period} revision={current?.revision} />;
  const labels = Object.fromEntries(importLabels.map((k) => [k, t(k)])) as Labels;
  const columns = [
    ['attempts', t('attempts')],
    ['contacts', t('contacts')],
    ['onTime', t('onTime')],
    ['lateContacts', a('lateCalls')],
    ['checked', t('checked')],
    ['lateReviews', a('lateReviews')],
    ['confirmed', t('verified')],
  ] as const;
  const actionCount = (row: (typeof staff)[number], key: (typeof columns)[number][0]) =>
    row[key] > 0 && (key === 'lateContacts' || key === 'lateReviews') ? (
      <StatusLabel tone="danger">{row[key]}</StatusLabel>
    ) : (
      row[key]
    );
  const titleStyle = 'text-base font-semibold';
  const note = 'text-sm text-secondary-foreground';
  const box = 'grid min-w-0 content-start gap-4 p-4';
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title={t('title')}
        breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[{ href: root, label: care('title') }, { label: t('report') }]}
        meta={
          current && (
            <>
              <StatusLabel tone={active ? 'blue' : 'gray'}>
                {t(active ? 'current' : 'replaced')} · {t('version')} {current.revision}
              </StatusLabel>
              <span className="wrap-anywhere">
                {current.source} · {t('asOf')} {current.asOf}
              </span>
            </>
          )
        }
      />
      <form className="flex flex-wrap items-end gap-3">
        <Label className="grid min-w-0 gap-1">
          {t('period')}
          <Input type="month" name="period" defaultValue={period} required />
        </Label>
        <SubmitButton variant="secondary">{t('show')}</SubmitButton>
      </form>
      {ctx.actor.staffRole === 'admin' && <MonthImport key={period} period={period} labels={labels} />}
      {!totals ? (
        <Alert>{t('empty')}</Alert>
      ) : (
        <>
          <Card className={box}>
            <dl className="grid grid-cols-2 gap-4 tabular-nums laptop:grid-cols-4">
              {(
                [
                  [t('churn'), totals.percent === null ? t('noBase') : ratio(totals.lost, totals.paidOpen)],
                  [t('start'), totals.paidOpen],
                  [t('lost'), totals.lost],
                  [t('end'), totals.paidClose],
                ] as const
              ).map(([label, n]) => (
                <div key={label}>
                  <dt className={note}>
                    {label === t('lost') && totals.lost > 0 && current ? (
                      <TextLink href={base + '&version=' + current.revision + '&loss=all'}>{losses('title')}</TextLink>
                    ) : (
                      label
                    )}
                  </dt>
                  <dd className="mt-1 text-lg font-semibold">{n}</dd>
                </div>
              ))}
            </dl>
            <p className={note}>{t('formula')}</p>
          </Card>
          {report.warnings && <WarningResults data={report.warnings} month={month} ratio={ratio} />}
          <div className="grid gap-4 laptop:grid-cols-2">
            <Reasons rows={report.reasons} total={totals.lost} month={month} ratio={ratio} />
            <Card className={box}>
              <h2 className={titleStyle}>{t('after')}</h2>
              <div className="grid gap-1 rounded-card bg-card-soft p-3">
                <span className="text-sm font-medium">{a('retained')}</span>
                <strong className="text-lg tabular-nums">
                  {portfolio.base ? ratio(portfolio.retained, portfolio.base) : a('noContacts')}
                </strong>
              </div>
              <Figures
                items={[
                  [t('churn'), ratio(portfolio.lost, portfolio.base)],
                  [t('renewRate'), renewal && !portfolio.pending ? ratio(portfolio.renewed, portfolio.due) : t('none')],
                  [t('missing'), portfolio.missing],
                  [t('conflicts'), portfolio.conflicts],
                ]}
              />
              <p className={note}>{t('afterHint')}</p>
            </Card>
          </div>
        </>
      )}
      <Card className={box}>
        <h2 className={titleStyle}>{t('activity')}</h2>
        <p className={note}>{t('activityHint')}</p>
        <DelaySummary team={team} month={month} />
        <div className="grid gap-4 laptop:grid-cols-2">
          <Figures
            items={[
              [t('first'), ratio(team.onTime, team.eligible)],
              [t('checks'), ratio(team.checked, team.due)],
              [t('reviewDay'), ratio(team.reviewDay, team.due)],
              [t('confirmed'), ratio(team.confirmed, team.due)],
            ]}
          />
          <Figures
            items={[
              [t('early'), team.early],
              [t('planned'), team.planned],
              [t('falseAlarms'), team.falseAlarms],
            ]}
          />
        </div>
        <h3 className={titleStyle}>{t('staff')}</h3>
        {staff.length ? (
          <>
            <TableFrame label={t('staff')} className="hidden laptop:block">
              <Table>
                <THead>
                  <tr>
                    <Th>{t('person')}</Th>
                    {columns.map(([key, label]) => (
                      <Th key={key} className="whitespace-normal py-2 text-end">
                        {label}
                      </Th>
                    ))}
                  </tr>
                </THead>
                <tbody>
                  {staff.map((row, i) => (
                    <Tr key={i}>
                      <Td className="wrap-anywhere">{row.name ?? care('former')}</Td>
                      {columns.map(([key]) => (
                        <Td key={key} className="text-end tabular-nums">
                          {actionCount(row, key)}
                        </Td>
                      ))}
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableFrame>
            <ul aria-label={t('staff')} className="grid gap-3 tablet:grid-cols-2 laptop:hidden">
              {staff.map((row, i) => (
                <li key={i} className="grid content-start gap-2 rounded-card bg-card-soft p-3 text-sm">
                  <strong className="wrap-anywhere">{row.name ?? care('former')}</strong>
                  <dl className="grid gap-2 tabular-nums">
                    {columns.map(([key, label]) => (
                      <div key={key} className="flex items-baseline justify-between gap-2">
                        <dt>{label}</dt>
                        <dd className="font-medium">{actionCount(row, key)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={note}>{t('none')}</p>
        )}
        <p className={note}>
          {t('staffHint')} {a('staffHint')}
        </p>
      </Card>
      {totals && (
        <div className="grid gap-4 laptop:grid-cols-2">
          <Card className={box}>
            <h2 className={titleStyle}>{t('renewal')}</h2>
            {!renewal ? (
              <p className={note}>{t('noRenewal')}</p>
            ) : (
              <>
                <Figures
                  items={[
                    [t('due'), renewal.due],
                    [t('renewed'), renewal.renewed],
                    [t('notRenewed'), renewal.notRenewed],
                    [t('pending'), renewal.pending],
                    [t('renewRate'), renewal.complete ? ratio(renewal.renewed, renewal.due) : t('none')],
                  ]}
                />
                {!renewal.complete && <p className={note}>{t('incompleteRenewal')}</p>}
              </>
            )}
          </Card>
          <Card className={box}>
            <h2 className={titleStyle}>{t('coverage')}</h2>
            <Figures
              items={[
                [t('linkedOpen'), ratio(totals.linkedOpen, totals.paidOpen)],
                [t('outside'), totals.outside],
                [t('unresolved'), totals.unresolved],
                [t('kept'), totals.retained],
                [t('added'), totals.added],
              ]}
            />
          </Card>
        </div>
      )}
      {versions.length > 0 && (
        <Card className={box}>
          <h2 className={titleStyle}>{t('versions')}</h2>
          {versions.map((v, i) => (
            <div key={v.revision} className="grid gap-1 border-t border-border pt-3 text-sm wrap-anywhere">
              <div className="flex flex-wrap items-center gap-2">
                <TextLink href={base + '&version=' + v.revision}>
                  {t('version')} {v.revision}
                </TextLink>
                <StatusLabel tone={i ? 'gray' : 'blue'}>{t(i ? 'replaced' : 'current')}</StatusLabel>
                <span>
                  {v.source} · {v.author ?? care('former')} · {d.dateTime(v.createdOn)}
                </span>
              </div>
              {v.reason && (
                <p className={note}>
                  {t('reason')} · {v.reason}
                </p>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
