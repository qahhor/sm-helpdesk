import { Activity, CalendarClock, History, ListChecks, PhoneCall, Users } from 'lucide-react';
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
import { TIME_ZONE } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { inContactScope } from '@/modules/hdt/api/contacts';
import { buttonVariants } from '@/ui/components/button';
import { RecordPage } from '@/ui/components/RecordPage';
import { SectionTitle } from '@/ui/components/typography';
import { toSupportInput } from '../../../../datetime-input';
import { NextTime } from '../CareControls';
import { stageTone } from '../CaseList';
import { caseHref, ownerNames, queueReturn, savedList, taskKey } from '../desk';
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
  const names = ownerNames(staff);
  const name = (id: string) => names.get(id) ?? t('former');
  const owners = staff
    .filter((p) => p.role === 'care' && p.userId !== item.ownerId)
    .map((p) => [p.userId, name(p.userId)] as const);
  const review = item.status === 'review';
  const now = new Date();
  const due = review && item.nextDueOn && item.nextDueOn <= now;
  const { overdue, contactSoon, contactLate, nextLate } = timing;
  const contact = item.status === 'contact';
  const actions = [];
  if (contact) actions.push('attempt', 'contact');
  if (item.status === 'working') actions.push('done');
  if (due) actions.push('confirm', 'attempt');
  if (review) actions.push('repeat');
  const linked = events.find((e) => e.linkedTicket && e.ticketNumber);
  const active = signals.filter(s => !s.clearedOn);
  const advice = riskAdvice(active.map(s => s.signalKind), false);
  const needsReport = item.escalationOn && !item.reportedOn && !item.closedOn;
  const query = await searchParams;
  const list = savedList(query.list);
  const back = queueReturn(list);
  const orgUrl = '/agent/organizations/' + org.orgId;
  const available = await inContactScope(ctx, org.orgId);
  const editable = enabled && !item.closedOn && (canEdit || !item.ownerId);
  const agreement = events.find(e => e.eventKind === 'contact' && e.note);
  const nextFirst = item.nextDueOn && timing.deadline?.getTime() === item.nextDueOn.getTime();
  const task = taskKey(item.status, item.ownerId);
  const owner = item.ownerId ? name(item.ownerId) : t('unassigned');
  const minimum = toSupportInput(new Date(now.getTime() + 60_000));
  const stamp = (date: Date) => d.dateTime(date, TIME_ZONE);
  const summary = 'min-h-control cursor-pointer rounded-control py-2 text-sm font-medium text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring';
  const labels = { title: t('nextOn'), quick: t('desk.time'), hour: t('desk.hour'), tomorrow: t('desk.tomorrow'), later: t('desk.later') };
  return (
    <RecordPage
      title={org.name}
      breadcrumbsLabel={agent('breadcrumbs')}
      breadcrumbs={[{ href: back, label: t('title') }, { label: org.name }]}
      labels={<>
        <StatusLabel tone={stageTone(item.status)}>{t(item.status)}</StatusLabel>
        {overdue && <StatusLabel tone="danger">{t('overdue')}</StatusLabel>}
        {contactSoon && <StatusLabel tone="orange">{t('contactSoon')}</StatusLabel>}
        {risk && <StatusLabel tone="orange">{t('risk')}</StatusLabel>}
        {org.category && <span>{t('category')} {org.category}</span>}
        {org.externalCompanyId && <span className="min-w-0 tabular-nums wrap-anywhere">ID {org.externalCompanyId}</span>}
        <TextLink href={orgUrl}>{t('org')}</TextLink>
        {item.previousCaseId && <TextLink href={caseHref(item.previousCaseId, list)}>{t('previous')}</TextLink>}
      </>}
      action={<>
        <Link href={orgUrl + '?tab=people'} className={buttonVariants({ variant: 'secondary', className: 'max-tablet:px-2 max-tablet:text-xs' })}>
          <Users aria-hidden className="size-4" />{t('desk.people')}
        </Link>
        {available && <Link href={'/agent/contacts?orgId=' + org.orgId} className={buttonVariants({ variant: 'secondary', className: 'max-tablet:px-2 max-tablet:text-xs' })}>
          <PhoneCall aria-hidden className="size-4" />{agent('ccw.title')}
        </Link>}
      </>}
      notices={<>
        {query.saved === '1' && <Alert tone="success">{t('saved')}</Alert>}
        {!enabled && <Alert>{t('disabled')}</Alert>}
        {needsReport && <Alert tone="danger">{t('escalate')}</Alert>}
      </>}
      asideLabel={t('desk.account')}
      aside={<>
        <Card className="grid min-w-0 gap-3 p-4">
          <SectionTitle className="inline-flex items-center gap-2"><Activity aria-hidden className="size-4 text-link" />{t('signals')}</SectionTitle>
          {!active.length && <p className="text-sm text-secondary-foreground">{t('noActiveSignals')}</p>}
          <ul className="divide-y divide-border text-sm">
            {signals.map(s => (
              <li key={s.signalId} className="flex items-start gap-2 py-2 first:pt-0 last:pb-0">
                <span aria-hidden className={'mt-1.5 size-2 shrink-0 rounded-chip ' + (s.clearedOn ? 'bg-muted-foreground' : 'bg-label-orange-fg')} />
                <div className="min-w-0 wrap-anywhere">
                  <span className="font-medium">{signal(s.signalKind)}{evidence(s.signalKind, s.stats)}</span>
                  <time className="mt-1 block text-xs text-secondary-foreground" dateTime={s.detectedOn.toISOString()}>{stamp(s.detectedOn)}</time>
                  {s.clearedOn && <span className="text-xs text-label-green-fg">{t('cleared')} · {stamp(s.clearedOn)}</span>}
                </div>
              </li>
            ))}
          </ul>
          <TextLink href={root + '/prevention#org-' + org.orgId}>{t('prevention')}</TextLink>
        </Card>
        <Card className="grid min-w-0 gap-3 p-4">
          <SectionTitle className="inline-flex items-center gap-2"><CalendarClock aria-hidden className="size-4 text-link" />{t('desk.account')}</SectionTitle>
          <dl className="grid gap-3 text-sm wrap-anywhere tabular-nums [&_dd]:mt-0.5 [&_dd]:font-medium [&_dt]:text-xs [&_dt]:text-secondary-foreground">
            <div><dt>{t('owner')}</dt><dd>{owner}</dd></div>
            {([
              ['detected', item.detectedOn, false], ['contactDue', item.contactDueOn, contactLate],
              ['contacted', item.contactedOn, false], [contact ? 'desk.recontact' : 'next', item.nextDueOn, nextLate],
              ['closed', item.closedOn, false],
            ] as const).map(([key, date, late]) => date && (
              <div key={key}>
                <dt>{t(key)}</dt>
                <dd className="flex flex-wrap items-center gap-2">
                  <time dateTime={date.toISOString()}>{stamp(date)}</time>
                  {late && <StatusLabel tone="danger">{t('overdue')}</StatusLabel>}
                </dd>
              </div>
            ))}
            {item.reasonCode && <div><dt>{t('reason')}</dt><dd>{t(item.reasonCode)}</dd></div>}
            {item.outcomeCode && <div><dt>{t('outcome')}</dt><dd>{t(item.outcomeCode)}</dd></div>}
          </dl>
        </Card>
      </>}
    >
      {!item.closedOn ? (
        <Card className="grid min-w-0 gap-3 p-4" data-care-task="">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid min-w-0 gap-1">
              <span className="text-xs text-secondary-foreground">{t('desk.now')} · {owner}</span>
              <SectionTitle className="flex items-center gap-2">
                <ListChecks aria-hidden className="size-5 shrink-0 text-link" />{t(task)}
              </SectionTitle>
            </div>
            {timing.deadline && <div className="grid gap-1 text-sm">
              <span className="text-xs text-secondary-foreground">
                {nextFirst && nextLate ? t('desk.lateNext') : contactLate ? t('desk.lateFirst') : t('desk.deadline')}
              </span>
              <time dateTime={timing.deadline.toISOString()} className={'font-semibold tabular-nums ' + (overdue ? 'text-destructive-on-bg' : '')}>
                {stamp(timing.deadline)}
              </time>
            </div>}
          </div>
          {risk && <div className="rounded-control bg-card-soft px-3 py-2 text-sm">
            <strong className="text-label-orange-fg">{t('desk.reason')} · </strong>
            {risk === 'leaving' ? t('riskLeaving') : t('riskCombined', { signals: [...new Set(active.map(s => signal(s.signalKind)))].join(', ') })}
          </div>}
          {agreement && <div className="border-s-2 border-primary ps-3 text-sm wrap-anywhere">
            <p className="mb-1 text-xs text-secondary-foreground">{t('desk.recent')} · {stamp(agreement.eventOn)}</p>
            <p className="whitespace-pre-wrap">{agreement.note}</p>
          </div>}
          {review && !due && item.nextDueOn && <p className="text-sm text-secondary-foreground">{t('desk.wait', { time: stamp(item.nextDueOn) })}</p>}
          <details className="grid min-w-0 gap-2 border-t border-border pt-1" open={!item.contactedOn}>
            <summary className={summary}>{t('assistant')}</summary>
            <p className="text-sm">{t(advice.action)}</p>
            {linked?.linkedTicket && linked.ticketNumber && (
              <SummaryBlock staff={ctx} ticketId={linked.linkedTicket} number={linked.ticketNumber} />
            )}
          </details>
          {enabled && !editable && <p className="text-sm text-secondary-foreground">{t('desk.noAccess')}</p>}
        </Card>
      ) : (
        <Card className="grid gap-1 p-4">
          <SectionTitle>{item.outcomeCode ? t(item.outcomeCode) : t('closed')}</SectionTitle>
          <p className="text-sm text-secondary-foreground">{owner} · {stamp(item.closedOn)}</p>
        </Card>
      )}
      {editable && (
        <Card className="grid min-w-0 gap-3 p-4" id="actions">
          <SectionTitle>{t('actions')}</SectionTitle>
          {!admin && !item.ownerId && (
            <CareForm kind="claim" label={t('claim')} errors={errors} list={list} primary>
              <Fields item={item} />
            </CareForm>
          )}
          {canEdit && needsReport && (
            <CareForm kind="report" label={t('report')} errors={errors} list={list}>
              <Fields item={item} />
            </CareForm>
          )}
          {canEdit && item.ownerId && actions.map(kind => {
            const title = t(kind === 'contact' ? 'record' : kind);
            const primary = ['contact', 'done', 'confirm'].includes(kind);
            const content = (
              <CareForm kind={kind} errors={errors} label={title} primary={primary} list={list}>
                <Fields item={item} />
                {kind === 'attempt' && !review && <p className="text-sm text-secondary-foreground">{t('desk.missed')}</p>}
                {['attempt', 'contact'].includes(kind) && (
                  <div className="grid w-full min-w-0 gap-3 tablet:grid-cols-2">
                    <Choice name="channel" label={t('channel')} choices={CARE_CHANNELS.map(k => [k, t(k)])} />
                    {kind === 'contact' && <Choice name="reason" label={t('reason')} choices={CARE_REASONS.map(k => [k, t(k)])} value="unknown" />}
                  </div>
                )}
                {kind === 'contact' && (
                  <Label className="grid w-full min-w-0 gap-1">
                    {t('ticket')}<Input name="ticketNumber" type="number" min={1} step={1} />
                  </Label>
                )}
                {kind !== 'attempt' && <Note label={t(kind === 'contact' ? 'plan' : 'note')} placeholder={kind === 'contact' ? t('desk.plan') : undefined} />}
                {['attempt', 'contact', 'repeat'].includes(kind) && <NextTime labels={labels} minimum={minimum} />}
              </CareForm>
            );
            return primary ? <div key={kind}>{content}</div> : (
              <details key={kind} className="min-w-0 rounded-control bg-card-soft px-3 open:pb-3">
                <summary className={summary}>{title}</summary>{content}
              </details>
            );
          })}
          {canEdit && owners.length > 0 && (
            <details className="min-w-0 border-t border-border" open={!item.ownerId}>
              <summary className={summary}>{t(item.ownerId ? 'desk.assign' : 'assign')}</summary>
              <CareForm kind="assign" label={t('assign')} errors={errors} list={list}>
                <Fields item={item} />
                <Choice name="ownerId" label={t('owner')} choices={owners} />
              </CareForm>
            </details>
          )}
          {admin && (
            <details className="min-w-0 border-t border-border">
              <summary className={summary}>{t('exception')}</summary>
              <CareForm kind="exception" label={t('exception')} errors={errors} list={list}>
                <Fields item={item} />
                <Choice name="outcome" label={t('outcome')} choices={CARE_EXCEPTIONS.map(k => [k, t(k)])} />
                <Label><input type="checkbox" name="contractChecked" className="size-4 accent-primary" /> {t('lost')}</Label>
                <Note label={t('note')} />
              </CareForm>
            </details>
          )}
        </Card>
      )}
      <Card className="grid min-w-0 gap-4 p-4">
        <SectionTitle className="flex items-center gap-2">
          <History aria-hidden className="size-4 text-link" />{t('history')}
        </SectionTitle>
        <ol data-care-history="" className="ms-2 grid min-w-0 text-sm">
          {events.map(e => {
            const details = e.details && typeof e.details === 'object' ? e.details : {};
            const next = Reflect.get(details, 'nextDueOn');
            const assignee = Reflect.get(details, 'ownerId');
            const contactEvent = e.eventKind === 'contact' || e.eventKind === 'attempt';
            const scheduled = (contactEvent || e.eventKind === 'done' || e.eventKind === 'repeat')
              && typeof next === 'string' && Number.isFinite(Date.parse(next));
            return (
              <li key={e.eventId} className="relative min-w-0 border-s border-border pb-5 ps-4 wrap-anywhere last:border-transparent last:pb-0">
                <span aria-hidden className={'absolute -start-1.5 top-1 size-3 rounded-chip border-2 border-card ' +
                  (e.eventKind === 'attempt' ? 'bg-label-orange-fg' : e.eventKind === 'contact' ? 'bg-label-green-fg' : 'bg-primary')} />
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <p className="font-medium">{t(`event_${e.eventKind}`)}{e.channel && ' · ' + t(e.channel)}</p>
                  <time dateTime={e.eventOn.toISOString()} className="text-xs text-secondary-foreground tabular-nums">{stamp(e.eventOn)}</time>
                </div>
                <div className="flex flex-wrap gap-x-3 text-xs text-secondary-foreground">
                  <span>{e.actorId ? name(e.actorId) : t('system')}</span>
                  {e.eventKind === 'assign' && typeof assignee === 'string' && <span>{t('owner')} · {name(assignee)}</span>}
                  {scheduled && <span>{t(e.eventKind === 'done' ? 'checkTask' : 'next')} · {stamp(new Date(next))}</span>}
                  {e.ticketNumber && <TicketRef number={e.ticketNumber} variant="inline" />}
                </div>
                {e.note && <p className="mt-2 rounded-control bg-card-soft px-3 py-2 whitespace-pre-wrap">{e.note}</p>}
              </li>
            );
          })}
        </ol>
      </Card>
    </RecordPage>
  );
}
