import { LockKeyhole, ClipboardCheck, MessageSquare, Phone, UserRound } from 'lucide-react';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { toneFor } from './desk';
import type { StaffContext } from '@/modules/hdc/api';
import { memberForStaff } from '@/modules/hdu/api';
import { confirmedParticipant, reconciliationCandidates } from '@/modules/hdh/api/contact-calls';
import { getTranslations } from 'next-intl/server';
import { checkFlow, defaultChecklist, type Checklist } from '@/modules/hdr/api/contact-scripts';
import { goals, opening, closing, nextStep, outcomes } from '@/modules/hdt/api/contacts';
import { CARE_REASONS } from '@/modules/hdt/api/client-care';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { TextLink } from '@/ui/components/TextLink';
import { Form, ConversationForms } from './Form';
import { Replacement, ScriptChoice } from './ScriptChoices';
import { Check, Choice, Due, Fields, Text, type View, type Item } from './view';

export async function Conversation({ item, v, ctx }: { item: Item; v: View; ctx: StaffContext }) {
  const { t, d, board, org, owner, errors, owners, options } = v;
  const { orgId, contactId, answers, version } = item;
  const plus = await getTranslations('agent.ccPlus');
  const partyId = !answers.checked.includes('identity')
    ? null
    : item.callId
      ? await confirmedParticipant(ctx, { orgId, callId: item.callId })
      : board.context?.participant;
  const party = partyId ? await memberForStaff(ctx, orgId, partyId) : null;
  const fields = <Fields orgId={orgId} id={contactId} version={version} />;
  const workspace = await getTranslations('agent.ccScripts.workspace');
  const sc = await getTranslations('agent.ccScripts');
  const cc = await getTranslations('agent.ccNext');
  const labText = await getTranslations('agent.ccLab');
  const suggestions = item.channel === 'phone' && !item.callId && item.ownerId === board.current.userId
    ? await reconciliationCandidates(ctx, contactId) : [];
  const phone = await getTranslations('agent.ccPhone');
  const flow = await getTranslations('agent.ccFlow');
  const work = await getTranslations('agent.ccWork');
  const detail = await getTranslations('agent.ccDetail');
  const summary = await getTranslations('agent.ccSummary');
  const links = await getTranslations('agent.ccLinks');
  const care = await getTranslations('agent.clientCare');
  const retention =
    item.goal === 'risk' &&
    board.cases.find(
      (c) =>
        c.orgId === orgId &&
        c.status === 'contact' &&
        c.ownerId &&
        (c.ownerId === board.current.userId || board.current.role === 'admin'),
    );
  const script = item.script as {
    reason?: string;
    steps: unknown;
    revision: number;
    checklist?: Checklist;
    options?: Array<{ scriptId: string; revision: number }>;
  };
  const requirements = script.checklist ?? defaultChecklist;
  if (!checkFlow(script.steps)) return <Alert tone="danger">{t('invalid')}</Alert>;
  const steps = script.steps;
  const step = nextStep(steps, answers.path);
  const editable = item.status === 'open' && item.ownerId === board.current.userId;
  const entry = 'step' in step ? answers.entries?.find(e => !e.stale && e.key === step.step.key) : undefined;
  const Channel = item.channel === 'phone' ? Phone : MessageSquare;
  const offered = 'step' in step ? Object.keys(step.step.routes) : [];
  return (
    <ConversationForms>
      <div className="@container min-w-0 wrap-anywhere">
        <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-2">
        <Card className="grid min-w-0 gap-3 p-3 tablet:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-2 text-base font-semibold">
              <Channel aria-hidden className="size-5 shrink-0 text-link" />{org(orgId)}
            </h2>
            <StatusLabel tone={toneFor(item.status === 'open' && answers.wrapOn ? 'wrap' : item.status)}>
              {item.status === 'open' && answers.wrapOn ? cc('wrap') : t(item.status)}
            </StatusLabel>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary-foreground">
            <span>{t(item.channel)}</span>
            <span className="inline-flex items-center gap-1"><UserRound aria-hidden className="size-4 shrink-0" />{owner(item.ownerId)}</span>
            <time dateTime={item.startedOn.toISOString()}>{d.dateTime(item.startedOn)}</time>
          </div>
          {editable && <div className="flex flex-wrap gap-x-4 text-sm font-medium text-link @4xl:hidden">
            <a className="inline-flex min-h-control-small items-center hover:underline" href={'#script-' + contactId}>{t('desk.script')}</a>
            <a className="inline-flex min-h-control-small items-center hover:underline" href={'#outcome-' + contactId}>{t('closing')}</a>
          </div>}
          <div className="flex flex-wrap gap-3">
            <TextLink href={'/agent/organizations/' + orgId} target="_blank" rel="noopener noreferrer">
              {t('details')} · {links('newTab')}
            </TextLink>
            {item.number && (
              <TextLink href={'/agent/tickets/' + item.number}>
                {t('ticket')} {item.number}
              </TextLink>
            )}
          </div>
          <section className="grid min-w-0 gap-2 rounded-control bg-card-soft p-3 text-sm">
            <h3 className="font-semibold">{summary('title')}</h3>
            <div>
              <StatusLabel className="max-w-full whitespace-normal" tone={answers.checked.includes('identity') ? 'green' : 'orange'}>
                {summary(answers.checked.includes('identity') ? 'identity' : 'unknown')}
              </StatusLabel>
              {answers.checked.includes('identity') && <> · {detail(answers.identityMethod ?? 'legacy')}</>}
            </div>
            {party?.state === 'active' ? (
              <TextLink
                target="_blank"
                rel="noopener noreferrer"
                href={'/agent/organizations/' + orgId + '/members/' + party.userId}
              >
                {party.name} · {links('newTab')}
              </TextLink>
            ) : (
              answers.checked.includes('identity') && <p>{detail('unlinked')}</p>
            )}
            {board.context?.category && (
              <p>
                {detail('category')} · {board.context.category}
              </p>
            )}
            {board.context?.language && (
              <p>
                {detail('language')} · {board.context.language.toUpperCase()}
              </p>
            )}
            <TextLink
              target="_blank"
              rel="noopener noreferrer"
              href={
                '/agent/organizations/' +
                orgId +
                '?tab=channels' +
                (party?.state === 'active' ? '&person=' + party.userId : '') +
                '#history'
              }
            >
              {t('history')} · {links('newTab')}
            </TextLink>
            {answers.handoff && (
              <div className="grid gap-1 break-words">
                <strong>
                  {detail('handoff')} · {owner(answers.handoff.author)} · {d.dateTime(new Date(answers.handoff.at))}
                </strong>
                <p className="whitespace-pre-wrap">{answers.handoff.note}</p>
              </div>
            )}
            {board.blocks.map((block) => (
              <Alert key={block.id}>
                {summary('stop')} · {t(block.goal)}
              </Alert>
            ))}
            {!!board.upcoming.length && <strong>{summary('soon')}</strong>}
            {board.upcoming.map((task) => (
              <TextLink
                key={task.taskId}
                target="_blank"
                rel="noopener noreferrer"
                href={'/agent/contacts?taskId=' + task.taskId + '&orgId=' + orgId}
              >
                {task.contactId ? t('promise') : t('note')} · {t(task.goal)} · {owner(task.ownerId)} · {d.dateTime(task.dueOn)} ·{' '}
                {links('newTab')}
              </TextLink>
            ))}
          </section>
          <div id={'script-' + contactId} className="grid min-w-0 scroll-mt-16 gap-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{t(item.goal)}</strong>
              <StatusLabel tone={script.revision ? 'blue' : 'gray'}>
                {script.revision ? t('version')+' '+script.revision : sc('fallback')}
              </StatusLabel>
            </div>
            {script.reason && script.reason !== 'fallback' && <p className="text-sm text-secondary-foreground">
              {['manual','untranslated'].includes(script.reason) ? flow(script.reason) : sc(script.reason)}
            </p>}
            {editable && (
              <details>
                <summary className="min-h-control-small cursor-pointer text-sm font-medium text-link">{t('changeScript')}</summary>
                <Form kind="changeScript" contactId={contactId} label={t('changeScript')} errors={errors}>
                  {fields}
                  <Replacement initial={item.goal} fixed={!!answers.taskId} goals={options(goals)}
                    versions={(script.options ?? []).map(option=>[option.scriptId,t('version')+' '+option.revision])}
                    labels={{goal:t('goal'),version:cc('script'),auto:cc('auto')}} />
                  <Text name="reason" label={t('reason')} />
                </Form>
              </details>
            )}
          </div>
          {!!(answers.previous?.length || answers.entries?.length) && (
            <details className="min-w-0 text-sm">
              <summary className="min-h-control-small cursor-pointer font-medium text-link">{workspace('previousAnswers')}</summary>
          {answers.previous?.map((old, i) => (
            <p key={old.at + i}>
              {work('history')} · {t('version')} {old.revision} ·{' '}
              {old.path.map((k, index) => (
                <span key={index}>
                  {index > 0 ? ' / ' : ''}
                  {old.staleFrom !== undefined && index >= old.staleFrom ? <s>{t(k)}</s> : t(k)}
                </span>
              ))}
              {old.staleFrom !== undefined && <> · {detail('stale')}</>}
            </p>
          ))}

          {answers.entries?.map((e, i) => (
            <p key={i} className="break-words">{owner(e.author)} · {e.key} · {e.skip ? plus('bypass') : plus('reply')} ·{' '}
              {e.stale ? <s>{e.skip || e.answer}</s> : e.skip || e.answer}</p>
          ))}
            </details>
          )}
          {answers.agreementMessage && item.number && <TextLink href={'/agent/tickets/'+item.number+'#message-'+answers.agreementMessage}>
            {plus('evidence')}</TextLink>}
          {!editable && <>
            {answers.recording && <p>{plus('warn')} · {plus(answers.recording)}</p>}
            {answers.feedback && <p>{plus('feedback')} · {plus(answers.feedback)}</p>}
            {answers.questions && <p>{plus('open')} · {answers.questions}</p>}
          </>}
          {answers.path.length > 0 && <p className="text-sm text-secondary-foreground">{answers.path.map(k=>t(k)).join(' / ')}</p>}
          {editable && item.channel==='chat' && !answers.wrapOn && answers.checked.includes('identity') && 'step' in step && (
            <details className="rounded-control border border-border p-3">
              <summary className="min-h-control-small cursor-pointer font-medium text-link">{work('manual')}</summary>
              <Form kind="insert" contactId={contactId} label={work('manual')} errors={errors}>
                {fields}
                <p className="whitespace-pre-wrap">{step.step.prompt[d.locale]}</p>
                <p className="text-sm text-secondary-foreground">{workspace('linkDraft')}</p>
              </Form>
            </details>
          )}
          {item.status === 'open' && answers.wrapOn && (
            <Alert>
              {cc('wrapHint')} · {d.dateTime(new Date(answers.wrapOn))}
            </Alert>
          )}
          {editable ? (
            <Form key={version} kind="save" contactId={contactId} label={t('save')} errors={errors}>
              {fields}
              {!answers.checked.includes('identity') && <Alert>{t('privacy')}</Alert>}
              {answers.path.map((key, index) => (
                <input key={index} type="hidden" name="path" value={key} />
              ))}
              <strong className="text-sm">
                {'step' in step ? sc('step')+' '+(answers.path.length+1)+' · '+workspace('say') : workspace('outcome')}
              </strong>
              <p className="rounded-control border-s-2 border-primary bg-selected p-3 font-semibold whitespace-pre-wrap text-selected-foreground">
                {'step' in step ? step.step.prompt[d.locale] : t(step.outcome)}
              </p>
              {'step' in step && (
                <>
                  <div className="grid gap-1.5 rounded-control bg-card-soft p-3 text-sm">
                    <strong className="inline-flex items-center gap-2"><LockKeyhole aria-hidden className="size-4" />{workspace('operator')}</strong>
                  {step.step.purpose && (
                    <p>
                      {sc('title')} · {step.step.purpose[d.locale]}
                    </p>
                  )}
                  {step.step.hint && (
                    <p>
                      {sc('hint')} · {step.step.hint[d.locale]}
                    </p>
                  )}
                  </div>
                  {step.step.regulation && (
                    <TextLink href={'/agent/solutions/' + step.step.regulation}>
                      {sc('regulation')} {step.step.regulation}
                    </TextLink>
                  )}
                </>
              )}
              {'step' in step && <>
                <input name="stepKey" type="hidden" value={step.step.key} />
                {step.step.input==='staff' ? <Choice name="reply" label={plus('staff')} empty={plus('unchecked')} choices={owners} value={entry?.answer} />
                : step.step.input && step.step.input!=='text' ?
                  <Label>{plus(step.step.input)}<Input key={step.step.key} name="reply"
                    type={step.step.input==='ticket'?'number':step.step.input} defaultValue={entry?.answer}/></Label>
                : <Text optional name="reply" label={plus('reply')} value={entry?.answer} />}
                <details open={!!entry?.skip}><summary>{plus('bypass')}</summary>
                  <Text optional name="bypass" label={t('reason')} value={entry?.skip} />
                  <p>{plus('newStep')}</p>
                </details>
              </>}
              <ScriptChoice
                labels={{choice:t('step'),stay:t('stay')}}
                options={[...offered,...(answers.path.length ? ['back'] : [])].map(value=>{
                  const route = nextStep(steps,value==='back' ? answers.path.slice(0,-1) : [...answers.path,value]);
                  return { value, label:t(value), next:'step' in route
                    ? (value==='back' ? t('previous') : workspace('nextStep'))+' · '+route.step.prompt[d.locale]
                    : workspace('outcome')+' · '+t(route.outcome) };
                })}
              />
              {(
                [
                  ['opening', opening],
                  ['closing', closing],
                ] as const
              ).map(([title, list]) => (
                <fieldset key={title} className="grid min-w-0 gap-2 rounded-control border border-border p-3">
                  <legend className="px-1 font-semibold text-link">
                    {t(title)} · {list.filter((k) => answers.checked.includes(k)).length}/{list.length}
                  </legend>
                  {list.map((k) => (
                    <div key={k}>
                      <Check
                        name="checked"
                        value={k}
                        label={t(k === 'history' ? 'historyCheck' : k) + ' · ' + flow(requirements[k]) + ' · ' +
                          plus(answers.checked.includes(k) ? 'checked' : answers.skips?.[k] || (k === 'survey' && answers.surveySkip)
                            ? 'skip' : answers.wrapOn ? 'exception' : 'unchecked')}
                        checked={answers.checked.includes(k)}
                      />
                      {k === 'identity' && (
                        <Choice
                          name="identityMethod"
                          label={detail('method')}
                          empty={plus('method')}
                          value={answers.identityMethod}
                          choices={['manual', 'account', 'procedure'].map((k) => [k, detail(k)])}
                        />
                      )}
                      {requirements[k] === 'conditional' && k !== 'survey' && k !== 'identity' && (
                        <details open={!!answers.skips?.[k]}>
                          <summary>{work('skip')}</summary>
                          <Text
                            name={'skip.' + k}
                            label={t(k === 'history' ? 'historyCheck' : k)}
                            optional
                            value={answers.skips?.[k]}
                          />
                        </details>
                      )}
                    </div>
                  ))}
                </fieldset>
              ))}
              {item.channel === 'phone' && <Choice name="recording" label={plus('warn')} empty={plus('unchecked')}
                choices={['none','told','denied'].map(k => [k,plus(k)])} value={answers.recording} />}
              <Choice name="feedback" label={plus('feedback')} empty={plus('unchecked')}
                choices={['confirmed','waiting','unresolved'].map(k => [k,plus(k)])} value={answers.feedback} />
              <Text optional name="questions" label={plus('open')} value={answers.questions} />
              {board.rated && <p>{plus('rated')}</p>}
              {board.messages.length > 0 && (!answers.agreementMessage || board.messages.some(m=>m.id===answers.agreementMessage)) &&
                <Choice name="agreementMessage" label={plus('evidence')} value={answers.agreementMessage ?? undefined}
                  empty={plus('manual')} choices={board.messages.map(m=>[m.id,d.dateTime(m.at)+' · '+m.id.slice(-6)])} />}
              {requirements.survey === 'conditional' && (
                <details open={!!answers.surveySkip}>
                  <summary className="cursor-pointer">{cc('skip')}</summary>
                  <Text name="surveySkip" label={cc('why')} optional value={answers.surveySkip} />
                </details>
              )}
            </Form>
          ) : (
            <>
              {item.outcome && <div className="flex flex-wrap items-center gap-2 font-semibold">{t('summary')}
                <StatusLabel tone={toneFor(item.outcome)}>{t(item.outcome)}</StatusLabel>
              </div>}
              {item.summary && <p className="whitespace-pre-wrap break-words">{item.summary}</p>}
              {answers.reason && <p className="whitespace-pre-wrap break-words">{answers.reason}</p>}
              {Object.entries(answers.marks).map(([key, mark]) => (
                <p key={key}>
                  {key.startsWith('skip.')
                    ? t(key === 'skip.history' ? 'historyCheck' : key.slice(5)) +
                      ' · ' +
                      answers.skips?.[key.slice(5) as keyof Checklist]
                    : key === 'surveySkip'
                      ? cc('skip') + ' · ' + answers.surveySkip
                      : t(key === 'history' ? 'historyCheck' : key)}{' '}
                  · {owner(mark.author)} · {d.dateTime(new Date(mark.at))}
                </p>
              ))}
            </>
          )}
        </Card>
        <Card id={'outcome-' + contactId} className="grid min-w-0 scroll-mt-16 gap-3 p-3 tablet:p-4">
          {editable && <h2 className="flex items-center gap-2 text-base font-semibold">
            <ClipboardCheck aria-hidden className="size-5 shrink-0 text-link" />{t('closing')}
          </h2>}
          {!editable && !!board.tasks.length && (
            <section className="grid min-w-0 gap-2">
              <h2 className="text-base font-semibold">{t('desk.next')}</h2>
              {board.tasks.map(task => (
                <div key={task.taskId} className="grid min-w-0 gap-1.5 rounded-control bg-card-soft p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <TextLink href={'/agent/contacts?taskId=' + task.taskId}>{t(task.goal)}</TextLink>
                    <StatusLabel tone={toneFor(task.status)}>{t(task.status)}</StatusLabel>
                  </div>
                  <p>{task.note}</p>
                  <span className="text-sm text-secondary-foreground">{owner(task.ownerId)} · {d.dateTime(task.dueOn)}</span>
                  {!task.finishedOn && task.dueOn < d.now && <span className="font-semibold text-destructive-on-bg">{t('overdue')}</span>}
                </div>
              ))}
            </section>
          )}
          {editable && (
            <>
              {!answers.wrapOn && (
                <Form kind="ended" contactId={contactId} label={cc('ended')} errors={errors}>
                  {fields}
                </Form>
              )}
              <p className="rounded-control bg-card-soft p-3 text-sm text-secondary-foreground">{t('exception')}</p>
              <Form kind="finish" contactId={contactId} label={t('finish')} errors={errors}>
                {fields}
                <Choice
                  name="outcome"
                  label={t('outcome')}
                  choices={options(outcomes)}
                  value={answers.draft?.outcome ?? ('outcome' in step ? step.outcome : undefined)}
                />
                <Text name="summary" label={t('summary')} value={answers.draft?.summary} />
                {retention && (
                  <fieldset className="grid min-w-0 gap-2">
                    <Check name="careId" value={retention.caseId} label={links('link')} />
                    <input type="hidden" name="careVersion" value={retention.version} />
                    <TextLink href={'/agent/client-care/' + retention.caseId}>{links('rule')}</TextLink>
                    <Choice
                      name="careReason"
                      label={care('reason')}
                      choices={CARE_REASONS.map((key) => [key, care(key)] as const)}
                      value="unknown"
                    />
                    <Label className="grid gap-1">
                      {links('next')}
                      <Input type="datetime-local" name="careNext" />
                    </Label>
                  </fieldset>
                )}
                <Text name="reason" label={t('reason')} optional value={answers.draft?.reason} />
                <Text name="promise" label={t('promise')} optional value={answers.draft?.promise} />
                <Due v={v} optional value={answers.draft?.due || answers.entries?.find(e=>!e.stale && e.key==='deadline')?.answer} />
                <details open={answers.draft?.actions?.some(a => !!a.note || !!a.due)}>
                  <summary>{plus('extra')}</summary>
                  {Array.from({ length: 5 }, (_, i) => {
                    const a = answers.draft?.actions?.[i];
                    const name = 'action.' + i + '.';
                    return <fieldset key={i} className="grid min-w-0 gap-2 py-2">
                      <legend>{t('promise')} {i + 2}</legend>
                      <Choice name={name + 'type'} label={plus('actionType')} choices={[[ 'work',plus('work')],['phone',t('phone')]]} value={a?.phone ? 'phone':'work'} />
                      <Text optional name={name + 'note'} label={t('promise')} value={a?.note} />
                      <Label>{t('due')}<Input type="datetime-local" name={name + 'due'} defaultValue={a?.due} /></Label>
                      <Choice name={name + 'owner'} label={t('owner')} choices={owners} value={a?.ownerId ?? item.ownerId} />
                    </fieldset>;
                  })}
                </details>
                <Choice name="ownerId" label={t('owner')} choices={owners} value={answers.draft?.ownerId ?? item.ownerId} />
              </Form>
            </>
          )}
          {item.channel === 'phone' && !item.callId && item.ownerId === board.current.userId && (
            <details>
              <summary className="cursor-pointer font-semibold">{phone('reconcile')}</summary>
              <p>{labText(suggestions.length ? 'chooseCall' : 'noCalls')}</p>
              {suggestions.map((call) => (
                <Form key={call.id} kind="reconcile" label={phone('reconcile')} errors={errors}>
                  {fields}
                  <input type="hidden" name="callId" value={call.id} />
                  <strong>{d.dateTime(call.start)} · {labText(call.direction)} · {labText('duration', { seconds: call.seconds ?? 0 })}</strong>
                  <span className="break-all">{call.id}</span>
                  <Text name="reason" label={t('reason')} />
                </Form>
              ))}
              <Form kind="reconcile" label={phone('reconcile')} errors={errors}>
                {fields}
                <Text name="callId" label={phone('callId')} />
                <Text name="reason" label={t('reason')} />
              </Form>
            </details>
          )}
          {item.status === 'open' && board.team && (editable || board.current.role === 'admin') && (
            <details>
              <summary className="cursor-pointer font-semibold">{t('transfer')}</summary>
              <Form kind="transfer" contactId={contactId} label={t('transfer')} errors={errors}>
                {fields}
                <Text name="note" label={detail('handoff')} optional />
                <Choice name="ownerId" label={t('owner')} choices={owners.filter(([id]) => id !== item.ownerId)} />
              </Form>
            </details>
          )}
          <details open={!editable && !board.tasks.length} className="min-w-0 text-sm">
            <summary className="min-h-control-small cursor-pointer font-semibold text-link">{t('events')}</summary>
            {board.events.map((event) => (
              <p className="border-t border-border py-2 break-words" key={event.eventId}>
                {d.dateTime(event.createdOn)} · {owner(event.actorId)} ·{' '}
                {event.eventKind === 'ended'
                  ? cc('ended')
                  : event.eventKind === 'reconcile'
                    ? phone('reconcile')
                    : event.eventKind === 'reviewRead'
                      ? work('reviewRead')
                      : event.eventKind === 'insert'
                        ? work('manual')
                        : t(event.eventKind)}{' '}
                · {event.version}
                {event.eventKind === 'transfer' && (
                  <span className="whitespace-pre-wrap"> {(event.details as { handoff?: string }).handoff}</span>
                )}
              </p>
            ))}
          </details>
        </Card>
        </div>
      </div>
    </ConversationForms>
  );
}
