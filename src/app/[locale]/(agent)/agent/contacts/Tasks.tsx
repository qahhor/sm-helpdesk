import { AlarmClock, CalendarClock, ChevronRight, ListChecks, PhoneIncoming, UserRound, X } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { attempts } from '@/modules/hdt/api/contacts';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { SectionTitle } from '@/ui/components/typography';
import { Participant, ParticipantSection, TaskRecipient } from './Participant';
import { deskHref, recordHref, toneFor } from './desk';
import { Form } from './Form';
import { TaskSettings, Choice, Due, Fields, Goal, root, Text, type View } from './view';

function participantLabels(t: View['t']) {
  return {
    search: t('desk.personSearch'), choose: t('desk.choosePerson'), without: t('desk.without'),
    person: t('desk.person'), empty: t('desk.noMembers'), loading: t('desk.loading'),
    failed: t('desk.failed'), load: t('desk.load'), retry: t('desk.retry'),
  };
}

export async function CreateTask({ v, orgId, close }: { v: View; orgId?: string; close: string }) {
  const { t, board, errors, owners } = v;
  const w = await getTranslations('agent.ccWork');
  const me = board.current.userId;
  return (
    <Card id="new-task" className="grid min-w-0 scroll-mt-16 gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle>{t('create')}</SectionTitle>
        <Link className={buttonVariants({variant:'ghost',size:'icon'})} href={close} aria-label={t('desk.close')}><X aria-hidden className="size-4" /></Link>
      </div>
      <p className="text-sm text-secondary-foreground">{t('desk.createHelp')}</p>
      <Form kind="create" label={t('create')} errors={errors}>
        <Fields />
        <TaskRecipient initial={orgId} orgs={v.orgs} title={w('setPerson')} labels={participantLabels(t)}
          organization={{search:t('desk.findOrg'),org:t('org'),choose:t('desk.choose'),empty:t('desk.noOrg')}} />
        <div className="grid min-w-0 items-end gap-3 tablet:grid-cols-2">
          <Goal v={v} />
          <Choice name="ownerId" label={t('owner')} empty={t('unassigned')}
            choices={board.manager ? owners : owners.filter(([id]) => id === me)} value={me} />
        </div>
        <Text name="note" label={t('note')} />
        <div className="grid min-w-0 items-end gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
          <Due v={v} />
          <TaskSettings v={v} />
        </div>
      </Form>
    </Card>
  );
}

function DueStamp({ v, due }: { v: View; due: Date | null }) {
  if (!due) return null;
  const late = due < v.d.now;
  const Icon = late ? AlarmClock : CalendarClock;
  return <span className={'inline-flex items-center gap-1.5 text-sm font-medium tabular-nums ' + (late ? 'text-destructive-on-bg' : 'text-secondary-foreground')}>
    <Icon aria-hidden className="size-4 shrink-0" />
    <span className="sr-only">{v.t('desk.due')}</span>
    <time dateTime={due.toISOString()}>{v.d.dateTime(due)}</time>
  </span>;
}

export async function Tasks({ v, orgId, params, people }: { v: View; orgId?: string; params: URLSearchParams; people: Map<string,string> }) {
  const plus = await getTranslations('agent.ccPlus');
  const detail = await getTranslations('agent.ccDetail');
  const phone = await getTranslations('agent.ccPhone');
  const { board, t, errors, owners, owner, org, options, d } = v;
  const me = board.current.userId;
  const w = await getTranslations('agent.ccWork');
  const links = await getTranslations('agent.ccLinks');
  const total = board.tasks.length + board.callbacks.length;
  return (
    <section className="grid min-w-0 content-start gap-3 wrap-anywhere @4xl:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle className="flex items-center gap-2">
          <ListChecks aria-hidden className="size-5 shrink-0 text-link" />
          {t('tasks')} <span className="text-sm text-secondary-foreground" title={t('desk.count')}>{total}</span>
        </SectionTitle>
        <span className="text-xs text-secondary-foreground">{t('desk.time')}</span>
      </div>
      {board.callbacks.length > 0 && (
        <Card className="min-w-0">
          <div className="grid gap-1.5 border-b border-border p-3 tablet:px-4">
            <h3 className="flex items-center gap-2 font-semibold">
              <PhoneIncoming aria-hidden className="size-4 shrink-0 text-label-orange-fg" />{links('wait')}
            </h3>
            <p className="text-xs leading-relaxed text-secondary-foreground">{t('manualHint')}</p>
          </div>
          <ul className="divide-y divide-border">
            {board.callbacks.map(c => {
              const late = c.dueOn && c.dueOn < d.now;
              const active = board.contacts.find(row => row.ticketId === c.ticketId && row.channel === 'phone' && row.status === 'open');
              return (
                <li key={c.ticketId} className="grid min-w-0 gap-2 p-3 hover:bg-card-soft tablet:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link className="font-semibold text-link hover:underline" href={deskHref(params,{orgId:c.orgId,search:''})}>{org(c.orgId)}</Link>
                    <StatusLabel tone={late ? 'danger' : 'orange'}>{late ? t('overdue') : t('desk.wait')}</StatusLabel>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-secondary-foreground">
                    <Link href={'/agent/tickets/' + c.number} className="inline-flex min-h-control-small items-center text-link hover:underline">
                      {t('ticket')} #{c.number}
                    </Link>
                    <DueStamp v={v} due={c.dueOn} />
                    <span className="inline-flex items-center gap-1.5"><UserRound aria-hidden className="size-4 shrink-0" />{owner(c.ownerId)}</span>
                  </div>
                  {active ? (
                    <TextLink href={recordHref('id',active.contactId,params)}>{active.ownerId === me ? t('desk.continue') : t('open')}</TextLink>
                  ) : (
                    <Form kind="start" label={t('startPhone')} errors={errors}>
                      <Fields orgId={c.orgId} />
                      <input type="hidden" name="channel" value="phone" />
                      <input type="hidden" name="ticketId" value={c.ticketId} />
                      <input type="hidden" name="goal" value="callback" />
                    </Form>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {board.team && orgId && (
        <Card className="grid gap-3 p-4">
          <details>
            <summary className="min-h-control-small cursor-pointer font-medium text-link">{w('block')}</summary>
            <Form kind="block" label={w('block')} errors={errors}>
              <Choice name="scope" label={w('block')} choices={[[ 'goal',t('goal')],['person',plus('address')],['number',plus('currentPhone')],['campaign',t('campaigns')],['all',plus('allGoals')]]}/>
              <Text name="target" optional label={plus('target')} />
              <Fields orgId={orgId} />
              <Goal v={v} />
              <Text name="reason" label={t('reason')} />
            </Form>
          </details>
          {board.blocks.map((block) => (
            <div key={block.id}>
              <strong className="text-destructive-on-bg">
                {block.scope==='all'?plus('allGoals'):block.scope==='person'?plus('address'):block.scope==='number'?plus('currentPhone'):block.scope==='campaign'?t('campaigns'):t(block.goal)} {block.target} · {w('block')}
              </strong>
              {board.current.role === 'admin' && (
                <Form kind="release" label={w('release')} errors={errors}>
                  <Fields orgId={orgId} />
                  <input type="hidden" name="goal" value={block.goal} />
                  <input type="hidden" name="refusalId" value={block.id} />
                  <Text name="reason" label={w('note')} />
                </Form>
              )}
            </div>
          ))}
        </Card>
      )}
      {!total && <Card className="p-4 text-sm text-secondary-foreground">{t('desk.empty')}</Card>}
      {board.tasks.map((task) => {
        const fields = <Fields orgId={task.orgId} id={task.taskId} version={task.version} />;
        const active = board.contacts.find((c) => c.answers.taskId === task.taskId && c.status === 'open');
        const mine = task.ownerId === me;
        const ready = !task.campaignPaused && (task.status === 'ready' || (task.status === 'scheduled' && task.dueOn <= d.now));
        return (
          <Card className="grid min-w-0 gap-3 p-3 tablet:p-4" key={task.taskId}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link className="font-semibold text-link hover:underline" href={root + '?orgId=' + task.orgId}>{org(task.orgId)}</Link>
              <div className="flex flex-wrap gap-1.5">
                <StatusLabel tone={toneFor(task.status)}>{t(task.status)}</StatusLabel>
                {!task.finishedOn && task.dueOn < d.now && <StatusLabel tone="danger">{t('overdue')}</StatusLabel>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong>{t(task.goal)}</strong>
              {task.contactLanguage && <span className="text-xs text-secondary-foreground">{detail('language')} · {task.contactLanguage.toUpperCase()}</span>}
            </div>
            <p className="whitespace-pre-wrap">{task.note}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-control bg-card-soft p-2 text-sm text-secondary-foreground">
              {task.finishedOn ? <span>{t('desk.due')} · {d.dateTime(task.dueOn)}</span> : <DueStamp v={v} due={task.dueOn} />}
              <span className="inline-flex items-center gap-1.5"><UserRound aria-hidden className="size-4 shrink-0" />{owner(task.ownerId)}</span>
              <span>{t('attempts')} · {task.attempts}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {!params.has('taskId') && (
                <Link className="inline-flex min-h-control-small items-center gap-1 font-medium text-link hover:underline" href={recordHref('taskId',task.taskId,params)}>
                  {t('desk.task')}<ChevronRight aria-hidden className="size-4" />
                </Link>
              )}
              {task.contactId && (
                <TextLink href={recordHref('id',task.contactId,params)} target="_blank" rel="noopener noreferrer">
                  {detail('source')} · {links('newTab')}
                </TextLink>
              )}
            </div>
            {task.conflict && !task.finishedOn && <Alert>{plus('conflict')}</Alert>}
            {board.changes.length > 0 && <details open><summary className="min-h-control-small cursor-pointer font-medium text-link">{plus('history')}</summary>
              {board.changes.map((event,i) => {
                const change = event.details as { due?: string; ownerId?: string; reason?: string };
                return <p key={i}>{d.dateTime(event.at)} · {owner(event.actor)} → {change.ownerId && owner(change.ownerId)}
                  {change.due && ' · ' + d.dateTime(new Date(change.due))} {change.reason}</p>;
              })}
            </details>}
            {task.dueOn.getTime() !== task.initialDueOn.getTime() && (
              <p>
                {t('initial')} {d.dateTime(task.initialDueOn)}
              </p>
            )}
            {task.personId && (
              <TextLink href={'/agent/organizations/' + task.orgId + '/members/' + task.personId}>
                {t('desk.person')} · {people.get(task.personId) || task.personId.slice(-6)}
              </TextLink>
            )}
            {task.completion && <p className="break-words">{task.completion}</p>}
            {task.originId && task.originId !== task.contactId && <TextLink href={recordHref('id',task.originId,params)}>{plus('origin')}</TextLink>}
            {task.result && <div className="flex flex-wrap items-center gap-2 text-sm">{t('desk.taskResult')} <StatusLabel tone={toneFor(task.result)}>{t(task.result)}</StatusLabel></div>}
            {task.campaignPaused && !task.finishedOn && <p>{w('campaignPaused')}</p>}
            {active ? (
              <TextLink href={recordHref('id',active.contactId,params)}>{active.ownerId === me ? t('desk.continue') : t('open')}</TextLink>
            ) : (
              !task.finishedOn && (
                <>
                  {!task.ownerId && ready && (
                    <Form kind="claim" label={t('claim')} errors={errors}>
                      {fields}
                    </Form>
                  )}
                  {board.team && (mine || board.manager) && !task.personId && !task.dialId && task.status !== 'verify' && (
                    <ParticipantSection title={w('setPerson')}>
                      <Form kind="setPerson" label={w('setPerson')} errors={errors}>
                        {fields}
                        <Participant orgId={task.orgId} labels={participantLabels(t)} />
                      </Form>
                    </ParticipantSection>
                  )}
                  {mine && task.dialId && (
                    <Form kind="recoverDial" label={detail('recover')} errors={errors}>
                      {fields}
                      <input type="hidden" name="dialId" value={task.dialId} />
                    </Form>
                  )}
                  {mine && task.actionOnly && <Form kind="fulfil" label={plus('fulfil')} errors={errors}>
                    {fields}<Text name="reason" label={plus('completion')} />
                  </Form>}
                  {mine && task.dialId && (
                    <Form kind="start" label={phone('confirm')} errors={errors}>
                      {task.personId && <TextLink href={'/agent/organizations/' + task.orgId}>{w('verifyPerson')}</TextLink>}
                      <Fields orgId={task.orgId} />
                      <input type="hidden" name="dialId" value={task.dialId} />
                      <input type="hidden" name="taskId" value={task.taskId} />
                      <input type="hidden" name="channel" value="phone" />
                      <input type="hidden" name="goal" value={task.goal} />
                      <Text name="callId" label={phone('callId')} />
                    </Form>
                  )}
                  {mine && !task.actionOnly && ready && board.allowDial && task.personId && (
                    <Form kind="dial" label={w('dial')} errors={errors}>
                      {fields}
                    </Form>
                  )}
                  {mine && !task.actionOnly && ready && (
                    <>
                      <Form kind="start" label={t('startPhone')} errors={errors}>
                        <Fields orgId={task.orgId} />
                        <input type="hidden" name="channel" value="phone" />
                        <input type="hidden" name="taskId" value={task.taskId} />
                        <input type="hidden" name="goal" value={task.goal} />
                        <p className="text-xs text-secondary-foreground">{t('manualHint')}</p>
                      </Form>
                      <details>
                        <summary className="min-h-control-small cursor-pointer font-medium text-link">{t('attempt')}</summary>
                        <Form kind="attempt" label={t('attempt')} errors={errors}>
                          {fields}
                          <Choice name="outcome" label={t('outcome')} choices={options(attempts)} />
                          <Text name="reason" label={t('reason')} />
                          <Due v={v} optional />
                        </Form>
                      </details>
                    </>
                  )}
                  {(mine || board.manager) && (
                    <>
                      {board.manager && !task.campaignPaused && (
                        <details>
                          <summary className="min-h-control-small cursor-pointer font-medium text-link">{t('assign')}</summary>
                          <Form kind="assign" label={t('assign')} errors={errors}>
                            {fields}
                            <Choice name="ownerId" label={t('owner')} choices={owners} value={task.ownerId ?? undefined} />
                          </Form>
                        </details>
                      )}
                      {(board.manager || task.status !== 'verify') &&
                        ['reschedule', 'cancel'].map((kind) => (
                          <details key={kind}>
                            <summary className="min-h-control-small cursor-pointer font-medium text-link">{t(kind)}</summary>
                            <Form kind={kind} label={t(kind)} errors={errors}>
                              {fields}
                              {kind === 'reschedule' && <Due v={v} />}
                              <Text name="reason" label={t('reason')} />
                            </Form>
                          </details>
                        ))}
                    </>
                  )}
                </>
              )
            )}
          </Card>
        );
      })}
    </section>
  );
}
