import { getTranslations } from 'next-intl/server';
import type { StaffContext } from '@/modules/hdc/api';
import { contactMessages, QA_CRITERIA, reviewDraft } from '@/modules/hdt/api/contact-quality';
import { reviewMediaDetail } from '@/modules/hdh/api/contact-qa';
import { Form } from './Form';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { TextLink } from '@/ui/components/TextLink';
import { QualityDraft } from './QualityDraft';
import { Check, Choice, Fields, root, Text, type View, type Item } from './view';

export async function Quality({
  ctx,
  item,
  v,
  offset,
  agentId: selected,
}: {
  ctx: StaffContext;
  item: Item;
  v: View;
  offset: number;
  agentId?: string;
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
  const base = root + '?id=' + contactId + '&agentId=';
  const href = base + focus + '&page=';
  return (
    <section id="quality" className="grid min-w-0 gap-4">
      <h2 className="text-base font-semibold">{t('review')}</h2>
      <nav className="flex flex-wrap gap-3">
        {participants.map((id) =>
          id === focus ? (
            <strong key={id}>
              {labels('focus')} · {owner(id)}
            </strong>
          ) : (
            <TextLink key={id} href={base + id + '&page=' + offset + '#quality'}>
              {owner(id)}
            </TextLink>
          ),
        )}
      </nav>
      {board.events
        .filter((e) => e.eventKind === 'transfer')
        .reverse()
        .map((e) => (
          <p key={e.eventId}>
            {t('transfer')} · {owner(e.actorId)} → {owner((e.details as { ownerId: string }).ownerId)} · {d.dateTime(e.createdOn)}
          </p>
        ))}
      {thread ? (
        <Card className="grid min-w-0 gap-2 p-4">
          {thread.messages.map((m, i) => (
            <div key={m.id} id={'message-' + m.id} className="min-w-0 target:underline">
              <strong>
                {i + offset + 1} · {m.type === 'staff' ? owner(m.author) : extra(m.type)} · {d.dateTime(m.time)}
                {m.auto
                  ? ' · ' + labels('auto')
                  : m.type === 'staff' && m.author === focus && m.time >= item.startedOn && item.endedOn && m.time <= item.endedOn
                    ? ' · ' + labels('focus')
                    : null}
              </strong>
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
            </div>
          ))}
          {offset > 0 && <TextLink href={href + (offset - 50)}>{t('previous')}</TextLink>}
          {thread.more && <TextLink href={href + (offset + 50)}>{t('next')}</TextLink>}
        </Card>
      ) : recording ? (
        <Card className="grid min-w-0 gap-2 p-4">
          <a href={audio} target="_blank" rel="noopener noreferrer" className="text-link underline">
            {extra('recording')}
          </a>
          {recording.tooLong && <p>{labText('tooLong')}</p>}
          {recording.transcript?.text && (
            <div className="whitespace-pre-wrap break-words">
              <strong>
                {qa('transcript')} {recording.transcript.language}
              </strong>
              <p>{recording.transcript.text}</p>
            </div>
          )}
        </Card>
      ) : (
        <p>{media?.reason ? labText(media.reason) : extra('noAudio')}</p>
      )}
      {participants
        .filter((id) => id === focus)
        .map((agentId) => {
          const reviews = board.reviews.filter((r) => r.agentId === agentId);
          const last = reviews[0];
          const self = agentId === ctx.actor.userId;
          const canGrade =
            board.team &&
            !self &&
            (!last || last.status === 'insufficient' || (last.status === 'disputed' && last.reviewerId !== ctx.actor.userId));
          const dispute = self && last?.status === 'published';
          const seen =
            last && board.events.some((e) => e.eventKind === 'reviewRead' && e.actorId === agentId && e.version === last.version);
          const messages =
            thread?.messages.flatMap((m, i) =>
              m.author === agentId &&
              m.type === 'staff' &&
              !m.auto &&
              m.time >= item.startedOn &&
              item.endedOn &&
              m.time <= item.endedOn
                ? [[m.id, String(offset + i + 1)] as const]
                : [],
            ) ?? [];
          for (const proof of Object.values(fields?.proofs ?? {})) {
            if (proof?.messageId && !messages.some(([id]) => id === proof.messageId))
              messages.push([proof.messageId, qa('savedMessage')]);
          }
          if (fields?.messageId && !messages.some(([id]) => id === fields.messageId))
            messages.push([fields.messageId, qa('savedMessage')]);
          return (
            <Card className="grid min-w-0 gap-3 p-4" key={agentId}>
              <strong>{owner(agentId)}</strong>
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
                  <div key={r.reviewId} className="break-words">
                    <strong>
                      {extra(r.status)} {r.score === null ? '' : r.score + '%'} · {d.dateTime(r.createdOn)}
                    </strong>
                    <div className="flex flex-wrap gap-2">
                      {points.values.map((n, i) => {
                        const criterion = QA_CRITERIA[i]!;
                        const proof = points.sources?.[criterion];
                        const source = proof ?? points;
                        const position = source.messageId ? thread?.positions.get(source.messageId) : undefined;
                        const title =
                          extra(criterion) + ' ' + n + (proof?.reason && proof.reason !== r.evidence ? ' · ' + proof.reason : '');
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
                    {r.isCritical && <strong>{extra('critical')}</strong>}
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
                  </Form>
                )
              )}
              {(canGrade || dispute) && (
                <QualityDraft
                  key={contactId + ':' + (last?.version ?? 0) + ':' + (saved?.revision ?? 0)}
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
                  <input type="hidden" name="revision" value={saved?.revision ?? 0} />
                  <input type="hidden" name="page" value={offset} />
                  {saved && (
                    <p>
                      {qa('expires')} {d.dateTime(saved.expiresOn)}
                    </p>
                  )}
                  {canGrade && (recording || messages.length > 0 || saved) && (
                    <>
                      <p>{extra('hint')}</p>
                      <div className="grid min-w-0 gap-2 tablet:grid-cols-2">
                        {QA_CRITERIA.map((k) => (
                          <div key={k} className="grid min-w-0 content-start gap-2">
                            <Choice
                              name={k}
                              value={fields?.[k]}
                              label={extra(k)}
                              empty={extra('insufficient')}
                              choices={['0', '1', '2'].map((n) => [n, n])}
                            />
                            <details open={!!fields?.proofs?.[k]}>
                              <summary className="cursor-pointer">
                                {detail('proof')} · {extra(k)}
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
                  {(item.script as {strictEvidence?:boolean}).strictEvidence && <p>{plus('strictEvidence')}</p>}
                  <Text name="evidence" value={fields?.evidence} label={extra('evidence')} />
                  {canGrade && <Text name="advice" value={fields?.advice} label={labels('advice')} />}
                </QualityDraft>
              )}
            </Card>
          );
        })}
    </section>
  );
}
