import { Activity, History, ListChecks } from 'lucide-react';
import { SummaryBlock } from '../../tickets/[number]/SummaryBlock';
import { riskAdvice } from '@/modules/hdt/api/client-care';
import { notFound } from 'next/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { CARE_CHANNELS, CARE_EXCEPTIONS, CARE_REASONS, careDetail, isHdtError } from '@/modules/hdt/api/client-care';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { TicketRef } from '@/ui/components/TicketRef';
import { CareForm } from '../CareForm';
import { careText, Choice, Fields, Note, root } from '../view';

export const generateMetadata = localizedTitle('agent.clientCare.title');

const counters: Record<string, string[]> = {
  low_ratings: ['low', 'rated'],
  nps_detractor: ['npsDetractors', 'npsAnswers'],
  reopened: ['reopened'],
  sla_breaches: ['slaBreached', 'slaDecided'],
  volume_spike: ['recent', 'prior'],
  competitor: ['competitorTickets'],
};

function evidence(kind: string, stats: unknown) {
  if (!stats || typeof stats !== 'object') return null;
  const values = (counters[kind] ?? []).map((k) => Reflect.get(stats, k));
  return values.length && values.every((v) => typeof v === 'number') ? ` (${values.join(' / ')})` : null;
}

export default async function DetailPage({ params, searchParams }: PageProps<'/[locale]/agent/client-care/[caseId]'>) {
  const ctx = await requireStaffActor();
  const { caseId } = await params;
  const { item, org, staff, signals, events, enabled, risk, timing } = await careDetail(ctx, caseId).catch((error) => {
    if (!isHdtError(error)) throw error;
    notFound();
  });
  const { t, d, agent, signal, errors } = await careText();
  const admin = ctx.actor.staffRole === 'admin';
  const canEdit = admin || item.ownerId === ctx.actor.userId;
  const name = (id: string) => staff.find((p) => p.userId === id)?.name ?? t('former');
  const owners = staff
    .filter((p) => p.role === 'care' && p.userId !== item.ownerId)
    .map((p) => [p.userId, p.name] as const);
  const review = item.status === 'review';
  const now = new Date();
  const due = review && item.nextDueOn && item.nextDueOn <= now;
  const { overdue, contactSoon, contactLate, nextLate } = timing;
  const contact = item.status === 'contact';
  const actions = [];
  if (contact) actions.push('contact');
  if (contact || due) actions.push('attempt');
  if (item.status === 'working') actions.push('done');
  if (due) actions.push('confirm');
  if (review) actions.push('repeat');
  const linked = events.find((e) => e.linkedTicket && e.ticketNumber);
  const advice = riskAdvice(signals.filter((s) => !s.clearedOn).map((s) => s.signalKind), false);
  const needsReport = item.escalationOn && !item.reportedOn && !item.closedOn;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title={org.name}
        breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[{ href: root, label: t('title') }, { label: org.name }]}
        meta={
          <>
            <StatusLabel tone={item.closedOn ? 'gray' : 'blue'}>{t(item.status)}</StatusLabel>
            {overdue && <StatusLabel tone="danger">{t('overdue')}</StatusLabel>}
            {contactSoon && <StatusLabel tone="orange">{t('contactSoon')}</StatusLabel>}
            {org.category && <StatusLabel tone="gray">{org.category}</StatusLabel>}
            <TextLink href={`/agent/organizations/${org.orgId}`}>{t('org')}</TextLink>
            {item.previousCaseId && <TextLink href={`${root}/${item.previousCaseId}`}>{t('previous')}</TextLink>}
          </>
        }
      />
      {(await searchParams).saved === '1' && <Alert tone="success">{t('saved')}</Alert>}
      {!enabled && <Alert>{t('disabled')}</Alert>}
      {needsReport && <Alert tone="danger">{t('escalate')}</Alert>}
      {!item.closedOn && <Card className="grid min-w-0 gap-2 p-4">
        <h2 className="font-semibold">{t('assistant')}</h2>
        <p className="text-sm">{t(advice.action)}</p>
        <TextLink href={root + '/prevention#org-' + org.orgId}>{t('prevention')}</TextLink>
        {linked?.linkedTicket && linked.ticketNumber && (
          <SummaryBlock staff={ctx} ticketId={linked.linkedTicket} number={linked.ticketNumber} />
        )}
      </Card>}
      {risk && (
        <Alert live={false}>
          <strong>{t('risk')}</strong>
          <div>
            {risk === 'leaving'
              ? t('riskLeaving')
              : t('riskCombined', {
                  signals: [...new Set(signals.filter((s) => !s.clearedOn).map((s) => signal(s.signalKind)))].join(
                    ', ',
                  ),
                })}
          </div>
        </Alert>
      )}
      <Card className="p-4">
        <dl className="grid grid-cols-2 gap-4 text-sm wrap-anywhere tabular-nums laptop:grid-cols-4 [&_dd]:mt-1 [&_dd]:font-semibold">
          <div>
            <dt className="text-secondary-foreground">{t('owner')}</dt>
            <dd>{item.ownerId ? name(item.ownerId) : t('unassigned')}</dd>
          </div>
          {(
            [
              ['detected', item.detectedOn],
              ['contactDue', item.contactDueOn],
              ['contacted', item.contactedOn],
              ['next', item.nextDueOn],
              ['closed', item.closedOn],
            ] as const
          ).map(
            ([key, date]) =>
              date && (
                <div key={key}>
                  <dt className="text-secondary-foreground">{t(key)}</dt>
                  <dd>
                    {d.dateTime(date)}
                    {((key === 'contactDue' && contactLate) || (key === 'next' && nextLate)) && (
                      <div>
                        <StatusLabel tone="danger">{t('overdue')}</StatusLabel>
                      </div>
                    )}
                  </dd>
                </div>
              ),
          )}
          {item.reasonCode && (
            <div>
              <dt className="text-secondary-foreground">{t('reason')}</dt>
              <dd>{t(item.reasonCode)}</dd>
            </div>
          )}
          {item.outcomeCode && (
            <div>
              <dt className="text-secondary-foreground">{t('outcome')}</dt>
              <dd>{t(item.outcomeCode)}</dd>
            </div>
          )}
        </dl>
      </Card>
      <div className="grid items-start gap-4 laptop:grid-cols-2 [&>*:only-child]:col-span-full">
        {enabled && !item.closedOn && (canEdit || !item.ownerId) && (
          <Card className="grid min-w-0 gap-4 p-4">
            <h2 className="flex items-center gap-2 border-b border-border pb-3 font-semibold">
              <ListChecks aria-hidden className="size-5 text-link" />
              {t('actions')}
            </h2>
            {!admin && !item.ownerId && (
              <CareForm kind="claim" label={t('claim')} errors={errors} primary>
                <Fields item={item} />
              </CareForm>
            )}
            {canEdit && needsReport && (
              <CareForm kind="report" label={t('report')} errors={errors}>
                <Fields item={item} />
              </CareForm>
            )}
            {canEdit &&
              item.ownerId &&
              actions.map((kind, i) => {
                const title = t(kind === 'contact' ? 'record' : kind);
                const content = (
                  <CareForm kind={kind} errors={errors} label={title} primary={i === 0}>
                    <Fields item={item} />
                    {['attempt', 'contact'].includes(kind) && (
                      <Choice name="channel" label={t('channel')} choices={CARE_CHANNELS.map((k) => [k, t(k)])} />
                    )}
                    {kind === 'contact' && (
                      <Choice
                        name="reason"
                        label={t('reason')}
                        choices={CARE_REASONS.map((k) => [k, t(k)])}
                        value="unknown"
                      />
                    )}
                    {kind === 'contact' && (
                      <Label className="grid w-full min-w-0 gap-1">
                        {t('ticket')}
                        <Input name="ticketNumber" type="number" min={1} step={1} />
                      </Label>
                    )}
                    {kind !== 'attempt' && <Note label={t(kind === 'contact' ? 'plan' : 'note')} />}
                    {['attempt', 'contact', 'repeat'].includes(kind) && (
                      <Label className="grid w-full min-w-0 gap-1">
                        {t('nextOn')}
                        <Input type="datetime-local" name="nextOn" required />
                      </Label>
                    )}
                  </CareForm>
                );
                return i === 0 ? (
                  <div key={kind}>{content}</div>
                ) : (
                  <details key={kind}>
                    <summary className="min-h-control cursor-pointer rounded-control py-2 text-sm font-medium text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      {title}
                    </summary>
                    {content}
                  </details>
                );
              })}
            {canEdit && owners.length > 0 && (
              <details open={!item.ownerId}>
                <summary className="min-h-control cursor-pointer rounded-control py-2 text-sm font-medium text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  {t('assign')}
                </summary>
                <CareForm kind="assign" label={t('assign')} errors={errors}>
                  <Fields item={item} />
                  <Choice name="ownerId" label={t('owner')} choices={owners} />
                </CareForm>
              </details>
            )}
            {admin && (
              <details>
                <summary className="min-h-control cursor-pointer rounded-control py-2 text-sm font-medium text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  {t('exception')}
                </summary>
                <CareForm kind="exception" label={t('exception')} errors={errors}>
                  <Fields item={item} />
                  <Choice name="outcome" label={t('outcome')} choices={CARE_EXCEPTIONS.map((k) => [k, t(k)])} />
                  <Label>
                    <input type="checkbox" name="contractChecked" /> {t('lost')}
                  </Label>
                  <Note label={t('note')} />
                </CareForm>
              </details>
            )}
          </Card>
        )}
        <div className="grid min-w-0 gap-4">
          <Card className="p-4">
            <h2 className="mb-3 flex items-center gap-2 font-semibold">
              <Activity aria-hidden className="size-5 text-link" />
              {t('signals')}
            </h2>
            <ul className="grid gap-2 text-sm">
              {signals.map((s) => (
                <li key={s.signalId} className="rounded-control bg-card-soft px-3 py-2">
                  <span className="font-medium">
                    {signal(s.signalKind)}
                    {evidence(s.signalKind, s.stats)}
                  </span>
                  <div className="text-secondary-foreground">
                    {d.dateTime(s.detectedOn)}
                    {s.clearedOn && ` · ${t('cleared')} ${d.dateTime(s.clearedOn)}`}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="p-4">
            <h2 className="mb-3 flex items-center gap-2 font-semibold">
              <History aria-hidden className="size-5 text-link" />
              {t('history')}
            </h2>
            <ol className="ms-2 grid text-sm">
              {events.map((e) => (
                <li
                  className="relative border-s border-border pb-4 ps-4 wrap-anywhere last:border-transparent last:pb-0"
                  key={e.eventId}
                >
                  <span
                    aria-hidden
                    className="absolute -start-1.5 top-1 size-3 rounded-chip border-2 border-card bg-primary"
                  />
                  <p className="font-medium">
                    {t(`event_${e.eventKind}`)}
                    {e.channel && ` · ${t(e.channel)}`}
                  </p>
                  <p className="text-secondary-foreground">
                    {d.dateTime(e.eventOn)} · {e.actorId ? name(e.actorId) : t('system')}
                  </p>
                  {e.ticketNumber && <TicketRef number={e.ticketNumber} variant="inline" />}
                  {e.note && (
                    <p className="mt-2 rounded-control bg-card-soft px-3 py-2 whitespace-pre-wrap">{e.note}</p>
                  )}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}
