import { getTranslations } from 'next-intl/server';
import { attempts } from '@/modules/hdt/api/contacts';
import { Card } from '@/ui/components/card';
import { TextLink } from '@/ui/components/TextLink';
import { Form } from './Form';
import { TaskSettings, Choice, Due, Fields, Goal, root, Text, type View } from './view';

export function Start({ v, orgId, ticketId, callId }: { v: View; orgId: string; ticketId?: string; callId?: string }) {
  const { t, errors } = v;
  const chat = ticketId && !callId;
  return (
    <Form kind="start" label={chat || callId ? t('start') : t('startPhone')} errors={errors}>
      <Fields orgId={orgId} />
      <input type="hidden" name="channel" value={chat ? 'chat' : 'phone'} />
      {ticketId && <input type="hidden" name="ticketId" value={ticketId} />}
      {callId && <input type="hidden" name="callId" value={callId} />}
      {!chat && !callId && <p>{t('manualHint')}</p>}
      <Goal v={v} />
    </Form>
  );
}

export async function Tasks({ v, orgId }: { v: View; orgId?: string }) {
  const plus = await getTranslations('agent.ccPlus');
  const detail = await getTranslations('agent.ccDetail');
  const phone = await getTranslations('agent.ccPhone');
  const { board, t, errors, owners, orgs, owner, org, options, d } = v;
  const me = board.current.userId;
  const w = await getTranslations('agent.ccWork');
  const links = await getTranslations('agent.ccLinks');
  return (
    <section className="grid min-w-0 content-start gap-3">
      <h2 className="text-base font-semibold">{t('tasks')}</h2>
      {board.callbacks.length > 0 && <h3 className="font-semibold">{links('wait')}</h3>}
      {board.callbacks.map((c) => (
        <Card key={c.ticketId} className="grid min-w-0 gap-2 p-4">
          <TextLink href={'/agent/tickets/' + c.number}>
            {links('open')} #{c.number} · {org(c.orgId)}
          </TextLink>
          <p>
            {owner(c.ownerId)} {c.dueOn && d.dateTime(c.dueOn)} {c.dueOn && c.dueOn < d.now && t('overdue')}
          </p>
          <Form kind="start" label={t('startPhone')} errors={errors}>
            <Fields orgId={c.orgId} />
            <input type="hidden" name="channel" value="phone" />
            <input type="hidden" name="ticketId" value={c.ticketId} />
            <input type="hidden" name="goal" value="callback" />
            <p>{t('manualHint')}</p>
          </Form>
        </Card>
      ))}
      {board.team && orgs.length > 0 && (
        <Card className="p-4">
          <details>
            <summary className="cursor-pointer font-semibold">{t('create')}</summary>
            <Form kind="create" label={t('create')} errors={errors}>
              <Text name="personId" label={w('personId')} optional />
              <Fields />
              <Choice name="orgId" label={t('org')} choices={orgs} value={orgId} />
              <Goal v={v} />
              <Text name="note" label={t('note')} />
              <Due v={v} />
              <TaskSettings v={v} />
              <Choice
                name="ownerId"
                label={t('owner')}
                empty={t('unassigned')}
                choices={board.manager ? owners : owners.filter(([id]) => id === me)}
                value={me}
              />
            </Form>
          </details>
        </Card>
      )}
      {board.team && orgId && (
        <Card className="grid gap-3 p-4">
          <details>
            <summary className="cursor-pointer font-semibold">{w('block')}</summary>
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
              <strong>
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
      {!board.tasks.length && <p>{t('empty')}</p>}
      {board.tasks.map((task) => {
        const fields = <Fields orgId={task.orgId} id={task.taskId} version={task.version} />;
        const active = board.contacts.find((c) => c.answers.taskId === task.taskId && c.status === 'open');
        const mine = task.ownerId === me;
        const ready = !task.campaignPaused && (task.status === 'ready' || (task.status === 'scheduled' && task.dueOn <= d.now));
        return (
          <Card className="grid min-w-0 gap-2 p-4" key={task.taskId}>
            <TextLink href={root + '?orgId=' + task.orgId}>{org(task.orgId)}</TextLink>
            <strong>
              {t(task.goal)} · {t(task.status)} {!task.finishedOn && task.dueOn < d.now && t('overdue')}
            </strong>
            {task.contactLanguage && (
              <p>
                {detail('language')} · {task.contactLanguage.toUpperCase()}
              </p>
            )}
            {task.contactId && (
              <TextLink href={root + '?id=' + task.contactId} target="_blank" rel="noopener noreferrer">
                {detail('source')} · {links('newTab')}
              </TextLink>
            )}
            <p className="whitespace-pre-wrap break-words">{task.note}</p>
            <p>
              {owner(task.ownerId)} · {d.dateTime(task.dueOn)} · {t('attempts')} {task.attempts}
            </p>
            {task.conflict && !task.finishedOn && <p role="alert">{plus('conflict')}</p>}
            {board.changes.length > 0 && <details><summary>{plus('history')}</summary>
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
                {w('personId')} · {task.personId}
              </TextLink>
            )}
            {task.completion && <p className="break-words">{task.completion}</p>}
            {task.originId && task.originId !== task.contactId && <TextLink href={root + '?id=' + task.originId}>{plus('origin')}</TextLink>}
            {task.result && <p>{t(task.result)}</p>}
            {task.campaignPaused && !task.finishedOn && <p>{w('campaignPaused')}</p>}
            {active ? (
              <TextLink href={root + '?id=' + active.contactId}>{t('open')}</TextLink>
            ) : (
              !task.finishedOn && (
                <>
                  {!task.ownerId && ready && (
                    <Form kind="claim" label={t('claim')} errors={errors}>
                      {fields}
                    </Form>
                  )}
                  {board.team && (mine || board.manager) && !task.personId && !task.dialId && task.status !== 'verify' && (
                    <details>
                      <summary className="cursor-pointer">{w('setPerson')}</summary>
                      <Form kind="setPerson" label={w('setPerson')} errors={errors}>
                        {fields}
                        <Text name="personId" label={w('personId')} />
                      </Form>
                    </details>
                  )}
                  {mine && task.actionOnly && <Form kind="fulfil" label={plus('fulfil')} errors={errors}>
                    {fields}<Text name="reason" label={plus('completion')} />
                  </Form>}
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
                        <p>{t('manualHint')}</p>
                      </Form>
                      <details>
                        <summary className="cursor-pointer">{t('attempt')}</summary>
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
                          <summary className="cursor-pointer">{t('assign')}</summary>
                          <Form kind="assign" label={t('assign')} errors={errors}>
                            {fields}
                            <Choice name="ownerId" label={t('owner')} choices={owners} value={task.ownerId ?? undefined} />
                          </Form>
                        </details>
                      )}
                      {(board.manager || task.status !== 'verify') &&
                        ['reschedule', 'cancel'].map((kind) => (
                          <details key={kind}>
                            <summary className="cursor-pointer">{t(kind)}</summary>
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
