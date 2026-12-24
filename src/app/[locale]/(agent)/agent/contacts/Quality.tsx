import { getTranslations } from 'next-intl/server';
import type { StaffContext } from '@/modules/hdc/api';
import { contactMessages, QA_CRITERIA, reviewDraft } from '@/modules/hdt/api/contact-quality';
import { reviewMediaDetail } from '@/modules/hdh/api/contact-qa';
import { Form } from './Form';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { TextLink } from '@/ui/components/TextLink';
import { MessageSquare, Phone, Headphones } from 'lucide-react';
import { Alert } from '@/ui/components/alert';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { reviewTone } from './review';
import { QualityDraft, Rating, UseMessage } from './QualityDraft';
import { Check, Choice, Fields, root, Text, type View, type Item } from './view';

export async function Quality({
  ctx,
  item,
  v,
  offset,
  agentId: selected,
  back,
}: {
  ctx: StaffContext;
  item: Item;
  v: View;
  offset: number;
  agentId?: string;
  back?: string;
}) {
  const detail = await getTranslations('agent.ccDetail');
  const labels = await getTranslations('agent.ccQuality');
  const plus = await getTranslations('agent.ccPlus');
  const qa = await getTranslations('agent.ccReview');
  const { board, d, t, extra, owner, errors } = v;
  const { contactId, orgId } = item;
  const chat = item.channel === 'chat';
  const thread = chat ? await contactMessages(ctx, contactId, offset) : null;
  const labText = await getTranslations('agent.ccLab');
  const media =
    item.answers.recording !== 'denied' && item.answers.recording !== 'none' && item.callId && !['missed', 'wrong'].includes(item.outcome ?? '')
      ? await reviewMediaDetail(ctx, { orgId, callId: item.callId })
      : null;
  const recording = media && 'duration' in media ? media : null;
  const participants = item.answers.participants.filter((id) => board.team || ctx.actor.userId === id);
  const focus = participants.find((id) => id === selected) ?? participants[0];
  const saved =
    focus && board.team && focus !== ctx.actor.userId
      ? await reviewDraft(ctx, {
          orgId,
          id: contactId,
          agentId: focus,
          version: board.reviews.find((r) => r.agentId === focus)?.version ?? 0,
        })
      : null;
  const fields = saved?.fields;
  const audio = '/api/calls/' + item.callId + '/recording';
  const base = root + '?id=' + contactId + (back ? '&back=' + encodeURIComponent(back) : '') + '&agentId=';
  const href = base + focus + '&page=';
  const w = await getTranslations('agent.ccReview.desk');
  const eligible = (m: NonNullable<typeof thread>['messages'][number]) => !!(
    m.author === focus && m.type === 'staff' && !m.auto && m.time >= item.startedOn && item.endedOn && m.time <= item.endedOn
  );
  const latest = board.reviews.find(r => r.agentId === focus);
  const self = focus === ctx.actor.userId;
  const canGrade = board.team && !self && (!latest || latest.status === 'insufficient' ||
    (latest.status === 'disputed' && latest.reviewerId !== ctx.actor.userId));
  const dispute = self && latest?.status === 'published';
  const strict = !!(item.script as {strictEvidence?: boolean}).strictEvidence;
  const marks = [w('mark0'),w('mark1'),w('mark2')];
  const Channel = chat ? MessageSquare : Phone;
  return (
    <section id="quality" className="grid min-w-0 scroll-mt-20 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold">
          <Channel aria-hidden className="size-5 shrink-0 text-link" />
          <span className="wrap-anywhere">{back?.startsWith('view=review') ? v.org(orgId) : t('review')} · {t(item.channel)}</span>
        </h2>
        <StatusLabel tone={reviewTone(latest?.status ?? 'pending')}>{latest ? extra(latest.status) : labels('pending')}</StatusLabel>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>{t(item.goal)}</span>
        {item.endedOn && <span>{d.dateTime(item.endedOn)}</span>}
        {item.outcome && <span>{t(item.outcome)}</span>}
        {back?.startsWith('view=review') && <a href="#contact-record" className="font-medium text-link hover:underline">{w('record')}</a>}
      </div>
      <nav aria-label={labels('focus')} className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{labels('focus')}</span>
        {participants.map(id => id === focus ? (
          <strong key={id} className="rounded-control bg-selected px-2 py-1 wrap-anywhere text-selected-foreground">{owner(id)}</strong>
        ) : <TextLink key={id} href={base + id + '&page=' + offset + '#quality'}>{owner(id)}</TextLink>)}
      </nav>
      {board.events.filter(e => e.eventKind === 'transfer').reverse().map(e => (
        <p key={e.eventId} className="text-sm">
          {t('transfer')} · {owner(e.actorId)} → {owner((e.details as { ownerId: string }).ownerId)} · {d.dateTime(e.createdOn)}
        </p>
      ))}
      <div className="grid min-w-0 items-start gap-3 @4xl:grid-cols-2">
        <Card className="grid min-w-0 gap-3 p-3 tablet:p-4 @4xl:sticky @4xl:top-20">
          <h3 className="font-semibold">{w(chat ? 'thread' : 'call')}</h3>
          {thread ? <>
            <div className="grid max-h-96 min-w-0 gap-3 overflow-y-auto">
              {thread.messages.length === 0 && <p className="text-sm text-muted-foreground">{w('noMessages')}</p>}
              {thread.messages.map((m,i) => {
                const active = eligible(m);
                return <div key={m.id} id={'message-' + m.id}
                  className={'grid min-w-0 scroll-mt-20 gap-2 rounded-control border-s-2 p-3 text-sm target:outline-2 target:-outline-offset-2 target:outline-ring ' +
                    (active ? 'border-primary bg-selected text-selected-foreground' : 'border-border bg-card-soft')}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <strong className="wrap-anywhere">{offset + i + 1} · {m.type === 'staff' ? owner(m.author) : extra(m.type)}</strong>
                    <span>{d.dateTime(m.time)}</span>
                    {m.auto ? <strong>{labels('auto')}</strong> : active ? <strong>{labels('focus')}</strong> : null}
                  </div>
                  <p className="wrap-anywhere whitespace-pre-wrap">{m.body}</p>
                  {active && (canGrade || dispute) && <div><UseMessage id={m.id} label={w('use')} /></div>}
                </div>;
              })}
            </div>
            {(offset > 0 || thread.more) && <div className="flex flex-wrap justify-between gap-2">
              {offset > 0 && <TextLink href={href + (offset - 50) + '#quality'}>{t('previous')}</TextLink>}
              {thread.more && <TextLink href={href + (offset + 50) + '#quality'}>{t('next')}</TextLink>}
            </div>}
          </> : recording ? <>
            <a href={audio} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 font-medium text-link hover:underline">
              <Headphones aria-hidden className="size-4" />{extra('recording')}
              {recording.duration != null && <span>· {Math.floor(recording.duration / 60)}:{String(recording.duration % 60).padStart(2,'0')}</span>}
            </a>
            {recording.tooLong && <p>{labText('tooLong')}</p>}
            {recording.transcript?.text && <div className="max-h-96 overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap">
              <strong>{qa('transcript')} {recording.transcript.language}</strong>
              <p>{recording.transcript.text}</p>
            </div>}
          </> : <Alert live={false}>{media?.reason ? labText(media.reason) : extra('noAudio')}</Alert>}
          {item.summary && <div className="grid min-w-0 gap-1 border-t border-border pt-3 text-sm">
            <strong>{w('summary')}</strong><p className="wrap-anywhere whitespace-pre-wrap">{item.summary}</p>
          </div>}
        </Card>
      {participants
        .filter((id) => id === focus)
        .map((agentId) => {
          const reviews = board.reviews.filter((r) => r.agentId === agentId);
          const last = reviews[0];
          const seen =
            last && board.events.some((e) => e.eventKind === 'reviewRead' && e.actorId === agentId && e.version === last.version);
          const messages =
            thread?.messages.flatMap((m, i) =>
              eligible(m)
                ? [[m.id, String(offset + i + 1) + ' · ' + m.body.slice(0,72)] as const]
                : [],
            ) ?? [];
          for (const proof of Object.values(fields?.proofs ?? {})) {
            if (proof?.messageId && !messages.some(([id]) => id === proof.messageId))
              messages.push([proof.messageId, qa('savedMessage')]);
          }
          if (fields?.messageId && !messages.some(([id]) => id === fields.messageId))
            messages.push([fields.messageId, qa('savedMessage')]);
          const enabled = canGrade && (chat ? messages.length > 0 : !!recording);
          return (
            <Card className="grid min-w-0 gap-3 p-3 tablet:p-4" key={agentId}>
              {self && !last && <Alert live={false}>{w('self')}</Alert>}
              {last?.status === 'disputed' && <Alert live={false}>{w('appeal')}</Alert>}
              {canGrade && !enabled && <p className="text-sm">{w(chat ? 'noEvidence' : 'noScore')}</p>}
              {reviews.map((r) => {
                const points = r.points as {
                  sources?: Record<string, { messageId?: string; from?: number; to?: number; reason: string }>;
                  values: number[];
                  messageId?: string;
                  from?: number;
                  to?: number;
                  strength?: string;
                  rules?: number;
                  speaker?: string;
                  language?: string;
                };
                const link = points.messageId && thread ? thread.positions.get(points.messageId) : undefined;
                return (
                  <div key={r.reviewId} className="grid min-w-0 gap-2 border-b border-border pb-3 text-sm wrap-anywhere">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusLabel tone={reviewTone(r.status)}>{extra(r.status)}</StatusLabel>
                      {r.score !== null && <strong className="text-lg">{r.score}%</strong>}
                      <span className="text-xs text-muted-foreground">{d.dateTime(r.createdOn)}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {points.values.map((n, i) => {
                        const criterion = QA_CRITERIA[i]!;
                        const proof = points.sources?.[criterion];
                        const source = proof ?? points;
                        const position = source.messageId ? thread?.positions.get(source.messageId) : undefined;
                        const title =
                          extra(criterion) + ' · ' + n + '/2' + (proof?.reason && proof.reason !== r.evidence ? ' · ' + proof.reason : '');
                        return position ? (
                          <TextLink key={i} href={href + position.offset + '#message-' + source.messageId}>
                            {title}
                          </TextLink>
                        ) : recording && source.to ? (
                          <a
                            key={i}
                            href={audio + '#t=' + source.from + ',' + source.to}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-link underline"
                          >
                            {title}
                          </a>
                        ) : (
                          <span key={i}>{title}</span>
                        );
                      })}
                    </div>
                    <p>
                      {owner(r.status === 'disputed' ? agentId : r.reviewerId)} · {labels('rules')} {points.rules ?? 1}
                    </p>
                    {link && (
                      <TextLink href={href + link.offset + '#message-' + points.messageId}>
                        {extra('message')} {link.number}
                      </TextLink>
                    )}
                    {points.to && (
                      <p>
                        {extra('from')} {points.from} · {extra('to')} {points.to}
                        {points.speaker && (
                          <>
                            {' '}
                            · {qa('manual')} · {qa(points.speaker)} · {points.language}
                          </>
                        )}
                        {recording && (
                          <>
                            {' '}
                            ·{' '}
                            <a
                              href={audio + '#t=' + points.from + ',' + points.to}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-link underline"
                            >
                              {qa('play')}
                            </a>
                          </>
                        )}
                      </p>
                    )}
                    {r.isCritical && <strong className="text-destructive-on-bg">{extra('critical')}</strong>}
                    {points.strength && (
                      <p>
                        {labels('strength')} · {points.strength}
                      </p>
                    )}
                    <p>
                      {extra('evidence')} · {r.evidence}
                    </p>
                    <p>
                      {labels('advice')} · {r.advice}
                    </p>
                  </div>
                );
              })}
              {seen ? (
                <p>{qa('seen')}</p>
              ) : (
                self &&
                last &&
                ['published', 'final'].includes(last.status) && (
                  <Form kind="ackReview" errors={errors} label={qa('read')}>
                    <Fields orgId={orgId} id={contactId} version={last.version} />
                    <input type="hidden" name="agentId" value={agentId} />
                    <input type="hidden" name="page" value={offset} />
                  </Form>
                )
              )}
              {(canGrade || dispute) && (
                <QualityDraft
                  key={contactId + ':' + (last?.version ?? 0) + ':' + (saved?.revision ?? 0)}
                  chat={chat}
                  strict={strict}
                  disputed={last?.status === 'disputed'}
                  texts={Object.fromEntries(['criteria','filled','needGrade','needMessage','needAudio','needProof','needClear','needDecision'].map(k => [k,w(k)]))}
                  initialCount={QA_CRITERIA.filter(k => fields?.[k]).length}
                  enabled={enabled}
                  save={qa('save')}
                  draftHint={qa('draftHint')}
                  kind={dispute ? 'dispute' : 'review'}
                  label={extra(dispute ? 'dispute' : 'grade')}
                  errors={errors}
                  preview={labels('preview')}
                  draft={labels('draft')}
                  criteria={QA_CRITERIA}
                  insufficient={extra('insufficient')}
                >
                  <Fields orgId={orgId} id={contactId} version={last?.version ?? 0} />
                  <input type="hidden" name="agentId" value={agentId} />
                  <input type="hidden" name="back" value={back} />
                  <input type="hidden" name="revision" value={saved?.revision ?? 0} />
                  <input type="hidden" name="page" value={offset} />
                  {saved && (
                    <p className="text-sm text-label-purple-fg">
                      {qa('expires')} {d.dateTime(saved.expiresOn)}
                    </p>
                  )}
                  {enabled && (
                    <>
                      <p className="text-sm text-muted-foreground">{marks.map((m,i)=> i + ' - ' + m).join(' · ')}</p>
                      <div className="grid min-w-0 divide-y divide-border">
                        {QA_CRITERIA.map((k) => (
                          <div key={k} className="grid min-w-0 gap-1 py-2">
                            <Rating name={k} value={fields?.[k]} label={extra(k)} marks={marks} unset={w('unset')} />
                            <details open={!!fields?.proofs?.[k]}>
                              <summary className="w-fit cursor-pointer text-xs text-link">
                                {w('proof')}<span className="sr-only"> · {extra(k)}</span>
                              </summary>
                              <Text optional name={k + '.reason'} label={extra('evidence')} value={fields?.proofs?.[k]?.reason} />
                              {chat ? (
                                <Choice
                                  name={k + '.messageId'}
                                  value={fields?.proofs?.[k]?.messageId}
                                  label={extra('message')}
                                  choices={messages}
                                  empty={detail('common')}
                                />
                              ) : (
                                (['from', 'to'] as const).map((bound) => (
                                  <Label key={bound} className="grid gap-1">
                                    {extra(bound)}
                                    <Input
                                      name={k + '.' + bound}
                                      type="number"
                                      min={0}
                                      defaultValue={fields?.proofs?.[k]?.[bound]}
                                    />
                                  </Label>
                                ))
                              )}
                            </details>
                          </div>
                        ))}
                      </div>
                      <p className="text-sm text-muted-foreground">{extra('hint')}</p>
                      <Check name="critical" label={extra('critical')} value="1" checked={fields?.critical === '1'} />
                      {chat ? (
                        <Choice
                          name="messageId"
                          value={fields?.messageId}
                          label={extra('message')}
                          choices={messages}
                          empty={extra('insufficient')}
                        />
                      ) : (
                        <>
                          <p>{qa('hint')}</p>
                          <Choice
                            name="speaker"
                            label={qa('speaker')}
                            value={fields?.speaker}
                            empty={extra('insufficient')}
                            choices={['staff', 'mixed', 'client', 'unknown'].map((k) => [k, qa(k)])}
                          />
                          <Choice
                            name="language"
                            label={qa('language')}
                            value={fields?.language}
                            empty={extra('insufficient')}
                            choices={['ru', 'uz', 'en', 'mixed'].map((k) => [k, k === 'mixed' ? qa(k) : k.toUpperCase()])}
                          />
                          {(['from', 'to'] as const).map((k) => (
                            <Label className="grid gap-1" key={k}>
                              {extra(k)}
                              <Input
                                name={k}
                                type="number"
                                min={0}
                                max={recording?.duration ?? undefined}
                                defaultValue={fields?.[k]}
                              />
                            </Label>
                          ))}
                        </>
                      )}
                    </>
                  )}
                  {dispute && chat && (
                    <Choice name="messageId" label={extra('message')} choices={messages} empty={labels('original')} />
                  )}
                  {canGrade && <Text name="strength" value={fields?.strength} label={labels('strength')} optional />}
                  {enabled && strict && <p>{plus('strictEvidence')}</p>}
                  <Text name="evidence" value={fields?.evidence} label={dispute ? w('why') : extra('evidence')} />
                  {canGrade && <Text name="advice" value={fields?.advice} label={labels('advice')} />}
                </QualityDraft>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
