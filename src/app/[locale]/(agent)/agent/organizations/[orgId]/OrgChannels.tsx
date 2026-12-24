import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { IdentityKind } from '@/modules/hdh/api/history';
import type { OrgTimeline } from '@/modules/hdh/api/timeline';
import { HISTORY_SOURCE_DAYS } from '@/modules/hdt/api/history';
import { ChannelIcon } from '@/ui/agent/ChannelIcon';
import { codeLabel } from '@/ui/agent/code-label';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Link } from '@/i18n/navigation';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SectionTitle } from '@/ui/components/typography';
import { TicketRef } from '@/ui/components/TicketRef';
import { Choice } from '../../client-care/view';
import { confirmCallPersonAction } from './actions';

const KINDS: readonly IdentityKind[] = ['telegram', 'whatsapp', 'phone', 'webchat', 'call', 'test'];

const link = 'font-medium text-link underline-offset-2 hover:underline';

type Props = { list: string; orgId: string; view: OrgTimeline; checking?: string };

export async function Timeline({ orgId, view, checking, list, member }: Props & {
  member?: { path: string; back: Record<string, string> };
}) {
  const [t, a, w, d] = await Promise.all([
    getTranslations('agent.ccTimeline'), getTranslations('agent'), getTranslations('agent.ccw'), getDates(),
  ]);
  const q = view.filters;
  const card = await getTranslations('agent.ccCard');
  const eventName = (kind: string) => t.has(kind) ? t(kind) : card(kind);
  const params = new URLSearchParams({ tab: 'channels', ...(list ? { list } : {}) });
  for (const [key, value] of Object.entries(q)) if (key !== 'before' && value) params.set(key, value);
  const root = '/agent/organizations/' + orgId;
  const here = root + '?' + params.toString() + (q.before ? '&before=' + encodeURIComponent(q.before) : '');
  // На карточке человека фильтры и страницы остаются внутри неё. Проверка звонка по-прежнему в организации.
  const target = member?.path ?? root;
  const fixed = member ? { tab: 'history', ...member.back } : { tab: 'channels', ...(list ? { list } : {}) };
  const page = new URLSearchParams(fixed);
  for (const [key, value] of Object.entries(q)) {
    if (key !== 'before' && !(member && key === 'person') && value) page.set(key, value);
  }
  const outcome = (key: string) => key === 'ticket' ? t('ticketLinked') : key === 'not_client' ? a('calls.notClient') : w(key);
  const taskLink = (id: string) => '/agent/contacts?taskId=' + id;
  const contactLink = (id: string) => '/agent/contacts?id=' + id;
  return (
    <Card id="history" className="@container min-w-0 scroll-mt-16" data-testid={member ? "person-history" : "org-channel-feed"}>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <SectionTitle>{t('events')}</SectionTitle>
        {member
          ? <Link className={link + ' text-sm'} href={here + '#history'}>{a('clientCard.desk.inOrg')}</Link>
          : <a href="#channel-summary" className={link + ' text-sm'}>{a('orgs.record.summary')}</a>}
      </CardHeader>
      <CardContent className="grid min-w-0 gap-1">
        <form key={here} action="#history" aria-label={a('orgs.record.historyFilters')} className="grid min-w-0 gap-2 border-b border-border pb-3">
          {Object.entries(fixed).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
          <div className={"grid min-w-0 items-end gap-2 @lg:grid-cols-2" + (member ? "" : " @xl:grid-cols-3")}>
          {!member && <Choice name="person" label={t('person')} choices={view.people} value={q.person} empty={w('all')} />}
          {!member && (view.morePeople || q.memberQuery) && (
            <Label className="grid min-w-0 gap-1">
              {card('memberQuery')}
              <Input name="memberQuery" type="search" maxLength={100} defaultValue={q.memberQuery} />
            </Label>
          )}
          <Choice name="channel" label={t('channel')} value={q.channel} empty={w('all')}
            choices={view.channels.map((key) => [key, a(`ticket.sources.${key}`)] as const)} />
          {view.kinds.length > 1 && (
            <Choice name="kind" label={t('kind')} value={q.kind} empty={w('all')}
              choices={view.kinds.map((key) => [key, eventName(key)] as const)} />
          )}
          </div>
          <details open={!!(q.owner || q.from || q.to || q.outcome)} className="min-w-0">
            <summary className="w-fit max-w-full cursor-pointer rounded-control py-2 text-sm font-medium text-link">{a('orgs.record.period')}</summary>
            <div className="grid min-w-0 items-end gap-2 rounded-control bg-card-soft p-3 @lg:grid-cols-2">
          <Label className="grid min-w-0 gap-1">
            {t('from')}
            <Input type="date" name="from" defaultValue={q.from} />
          </Label>
          <Label className="grid min-w-0 gap-1">
            {t('to')}
            <Input type="date" name="to" defaultValue={q.to} />
          </Label>
          <Choice name="owner" label={w('owner')} choices={view.owners} value={q.owner} empty={w('all')} />
          {view.outcomes.length > 0 && (
            <Choice name="outcome" label={w('outcome')} value={q.outcome} empty={w('all')}
              choices={view.outcomes.map((key) => [key, outcome(key)] as const)} />
          )}
            </div>
          </details>
          <div className="flex flex-wrap items-center gap-4">
            <SubmitButton>{w('filter')}</SubmitButton>
            <Link className={link + ' text-sm'} href={target + '?' + new URLSearchParams(fixed) + '#history'}>{w('reset')}</Link>
          </div>
        </form>
        {view.rows.length === 0 && <p className="text-sm text-secondary-foreground">{w('empty')}</p>}
        <ol aria-label={t('events')} data-history-feed="" className="flex min-w-0 flex-col">
          {view.rows.map((r) => {
            const url = r.kind === 'care' ? '/agent/client-care/' + r.id
              : r.taskId && !['transfer', 'contact', 'call'].includes(r.kind) ? taskLink(r.taskId)
              : r.contactId ? contactLink(r.contactId) : null;
            const status = r.status && (r.kind === 'call' ? a(`calls.status.${r.status}`)
              : r.kind === 'ticket' ? a(`queues.statuses.${r.status}`)
              : r.kind === 'care' ? a(`clientCare.${r.status}`) : w(r.status));
            return (
              <li key={r.kind + r.id} data-feed-kind={r.kind} className="flex min-w-0 gap-3 border-b border-border py-3 last:border-b-0">
                <span className="inline-flex size-control-small shrink-0 items-center justify-center rounded-control bg-card-soft text-secondary-foreground">
                <ChannelIcon kind={r.status === 'missed' ? 'missed' : r.channel ?? 'staff'} />
              </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="min-w-0 text-sm font-medium wrap-anywhere">
                      {r.kind === 'call' ? (
                        <>{a(`calls.direction.${r.direction}`)} · {r.phone ?? a('calls.hidden')}</>
                      ) : url ? (
                        <Link className={link} href={url}>{eventName(r.kind)}{r.goal && <> · {w(r.goal)}</>}</Link>
                      ) : (
                        <>{r.number && <TicketRef number={r.number} variant="inline" />} {r.title}</>
                      )}
                    </p>
                    <time className="text-xs text-muted-foreground" dateTime={r.stamp}>{d.dateTime(r.stamp)}</time>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary-foreground wrap-anywhere">
                    {r.channel && <span>{a(`ticket.sources.${r.channel}`)}</span>}
                    {status && (r.kind === 'ticket' && r.status
                      ? <TicketStatusLabel status={r.status} label={status} />
                      : <StatusLabel tone={r.status === 'missed' || r.status === 'overdue' ? 'danger' : r.status === 'done' || r.status === 'completed' ? 'green' : 'gray'}>{status}</StatusLabel>)}
                    {r.duration !== null && r.duration > 0 && <span>{Math.floor(r.duration / 60)}:{String(r.duration % 60).padStart(2, '0')}</span>}
                    {r.outcome && r.outcome !== r.status && <span>{outcome(r.outcome)}</span>}
                    {r.kind !== 'ticket' && r.number && <TicketRef number={r.number} variant="inline" />}
                    {r.contactId && (r.kind === 'call' || url !== contactLink(r.contactId)) && <Link className={link} href={contactLink(r.contactId)}>{t('contact')}</Link>}
                    {r.taskId && url !== taskLink(r.taskId) && <Link className={link} href={taskLink(r.taskId)}>{t('task')}</Link>}
                    {r.person && r.personName && (
                      <Link className={link} href={root + '/members/' + r.person + (list ? '?' + new URLSearchParams({ list }) : '')}>
                        {r.personName}{r.kind === 'call' && <> ({r.confirmed ? card('confirmed') : a('clientCard.org.callUnconfirmed')})</>}
                      </Link>
                    )}
                    {r.kind === 'call' && !r.person && <span>{card('unknown')}</span>}
                    {r.ownerName && <span>{['task', 'promise', 'ticket', 'contact', 'care', 'call'].includes(r.kind) ? w('owner') : card('actor')} · {r.ownerName}</span>}
                    {r.assigneeName && <span>{w('owner')} · {r.assigneeName}</span>}
                    {r.initialDue && +r.initialDue !== Number(r.due) && <span>{card('initial')} · {d.dateTime(r.initialDue)}</span>}
                    {r.due && <span>{w('due')} · {d.dateTime(r.due)}</span>}
                    {r.reason && <span>{card('reason')} · {r.reason}</span>}
                  </div>
                  {r.revision && (checking !== r.id ? (
                    <Link className={link + ' self-start text-sm'} prefetch={false} href={here + '&checking=' + r.id + '#confirm-person'}>
                      {card('verify')}
                    </Link>
                  ) : (
                      <form id="confirm-person" action={confirmCallPersonAction} className="grid min-w-0 gap-2 py-2 text-sm">
                        <input type="hidden" name="orgId" value={orgId} />
                        {list && <input type="hidden" name="list" value={list} />}
                    <input type="hidden" name="callId" value={r.id} />
                        <input type="hidden" name="revision" value={r.revision} />
                        {Object.entries(q).map(([key, value]) => <input key={key} type="hidden" name={'filter.' + key} value={value} />)}
                        <p className="text-secondary-foreground">{card('scope')}</p>
                        <Label className="grid min-w-0 gap-1">
                          {t('person')}
                          <Select name="person" required defaultValue="">
                            <option disabled value="">{card('choose')}</option>
                            {view.candidates.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                          </Select>
                        </Label>
                        <Label className="grid min-w-0 gap-1">
                          {card('basis')}
                          <Select name="basis" required defaultValue="">
                            <option disabled value="">{card('choose')}</option>
                            {r.number && <option value="ticket">{card('byTicket')}</option>}
                            <option value="conversation">{card('byTalk')}</option>
                          </Select>
                        </Label>
                        <SubmitButton>{card('save')}</SubmitButton>
                        <Link className={link} href={here + '#history'}>{card('back')}</Link>
                      </form>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap gap-3">
          {q.before && <Link className={link} href={target + '?' + page.toString() + '#history'}>{t('first')}</Link>}
          {view.next && (
            <Link className={link} href={target + '?' + page.toString() + '&before=' + encodeURIComponent(view.next) + '#history'}>{w('next')}</Link>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export async function OrgChannels({ orgId, view, checking, list }: Props) {
  const t = await getTranslations('agent');
  const c = await getTranslations('agent.clientCard');
  const d = await getDates();
  const kinds = KINDS.filter((kind) => (view.identityCounts[kind] ?? 0) > 0);
  return (
    <>
      <Timeline list={list} orgId={orgId} view={view} checking={checking} />
      <div id="channel-summary" className="flex scroll-mt-16 flex-wrap items-center justify-between gap-2">
        <SectionTitle>{t('orgs.record.summary')}</SectionTitle>
        <a href="#history" className={link + ' text-sm'}>{t('orgs.record.backToFeed')}</a>
      </div>
      <div className="grid min-w-0 gap-4 tablet:grid-cols-2">
        <Card data-testid="org-channel-identities">
          <CardHeader className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">{c('org.identitiesTitle')}</h2>
            <p className="text-sm text-secondary-foreground">{c('org.identitiesHint')}</p>
          </CardHeader>
          <CardContent>
            {kinds.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{c('org.identitiesEmpty')}</p>
            ) : (
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-sm">
                {kinds.map((kind) => (
                  <div key={kind} className="contents" data-identity-count={kind}>
                    <dt className="inline-flex min-w-0 items-center gap-2 wrap-anywhere">
                      <ChannelIcon kind={kind} />
                      {c(`channels.kinds.${kind}`)}
                    </dt>
                    <dd className="self-start rounded-chip bg-selected px-2 text-end font-semibold text-selected-foreground tabular-nums">{view.identityCounts[kind]}</dd>
                  </div>
                ))}
              </dl>
            )}
          </CardContent>
        </Card>

        <Card data-testid="org-channel-sources">
          <CardHeader>
            <h2 className="text-base font-semibold">{c('org.sourcesTitle', { days: HISTORY_SOURCE_DAYS })}</h2>
          </CardHeader>
          <CardContent>
            {view.sources.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{c('org.sourcesEmpty', { days: HISTORY_SOURCE_DAYS })}</p>
            ) : (
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-sm">
                {view.sources.map((row) => (
                  <div key={row.source} className="contents" data-source-count={row.source}>
                    <dt className="inline-flex min-w-0 items-center gap-2 wrap-anywhere">
                      <ChannelIcon kind={row.source} />
                      <span className="inline-block first-letter:uppercase">{t(`ticket.sources.${row.source}`)}</span>
                    </dt>
                    <dd className="self-start rounded-chip bg-selected px-2 text-end font-semibold text-selected-foreground tabular-nums">{row.count}</dd>
                  </div>
                ))}
              </dl>
            )}
          </CardContent>
        </Card>
      </div>

      <Card data-testid="org-channel-groups">
        <CardHeader>
          <h2 className="text-base font-semibold">{c('org.groupsTitle')}</h2>
        </CardHeader>
        <CardContent>
          {view.groups.length === 0 ? (
            <p className="text-sm text-secondary-foreground">{c('org.groupsEmpty')}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {view.groups.map((group) => (
                <li key={group.threadId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="inline-flex min-w-0 items-center gap-2 font-medium wrap-anywhere">
                    <ChannelIcon kind="telegram" />
                    {group.title ?? c('org.groupNoTitle')}
                  </span>
                  <span className="text-xs text-secondary-foreground">
                    {codeLabel(c, 'org.groupStates', group.status)}
                    {' · '}
                    {group.lastInboundOn ? c('org.lastInbound', { time: d.dateTime(group.lastInboundOn) }) : c('org.lastInboundNone')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
