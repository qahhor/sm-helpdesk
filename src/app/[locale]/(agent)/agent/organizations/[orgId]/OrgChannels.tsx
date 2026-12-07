import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { HISTORY_CALLS, type IdentityKind, type OrgChannelsView } from '@/modules/hdh/api/history';
import { HISTORY_SOURCE_DAYS, HISTORY_TICKETS } from '@/modules/hdt/api/history';
import { ChannelIcon } from '@/ui/agent/ChannelIcon';
import { HistoryFeed, type HistoryFeedItem } from '@/ui/agent/HistoryFeed';
import { Card, CardContent, CardHeader } from '@/ui/components/card';

// Вкладка "Все каналы" карточки организации (веха C7; CH-07, CH-52; план C7, решение 11; решение 0274): группы
// Telegram организации, сколько участников привязали каждый канал, обращения по источникам за 90 дней и последние
// обращения и звонки всех участников одной лентой. Данные собирает сервис orgChannels: звонки в ленту попадают
// только ролям линии, номер телефона частично. У служебной организации "Неопознанные" вкладки нет.

const link = 'font-medium text-link underline-offset-2 hover:underline';
/** Порядок счётчиков привязок: как каналы идут в настройках. */
const KINDS: readonly IdentityKind[] = ['telegram', 'whatsapp', 'phone', 'webchat', 'call', 'test'];

const duration = (s: number | null) => (s === null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

export async function OrgChannels({ orgId, orgName, view }: { orgId: string; orgName: string; view: OrgChannelsView }) {
  const t = await getTranslations('agent');
  const c = await getTranslations('agent.clientCard');
  const d = await getDates();
  const kinds = KINDS.filter((kind) => (view.identityCounts[kind] ?? 0) > 0);
  const person = (id: string | null, name: string | null) =>
    id && name ? (
      <Link href={`/agent/organizations/${orgId}/members/${id}`} className={link}>
        {name}
      </Link>
    ) : null;

  const items: HistoryFeedItem[] = view.feed.map((entry) => {
    const who = person(entry.personId, entry.personName);
    if (entry.kind === 'ticket') {
      const { ticket } = entry;
      return {
        key: `t-${ticket.number}`,
        kind: 'ticket',
        icon: ticket.source,
        when: d.dateTime(entry.at),
        title: (
          <>
            <Link href={`/agent/tickets/SUP-${ticket.number}`} className={link}>
              SUP-{ticket.number}
            </Link>{' '}
            {ticket.title}
          </>
        ),
        meta: (
          <>
            {t(`ticket.sources.${ticket.source}`)} · {t(`queues.statuses.${ticket.status}`)}
            {who && <> · {who}</>}
          </>
        ),
      };
    }
    const { call } = entry;
    const length = duration(call.durationS);
    return {
      key: `c-${call.callId}`,
      kind: 'call',
      icon: call.status === 'missed' ? 'missed' : 'call',
      when: d.dateTime(entry.at),
      // Фраза целиком в messages: порядок слов и регистр задаёт перевод (проверка C7, И12).
      title: c.rich('org.callTitle', {
        direction: call.direction,
        number: call.number ?? t('calls.hidden'),
        num: (chunks) => <span className="tabular-nums">{chunks}</span>,
      }),
      meta: (
        <>
          {t(`calls.status.${call.status}`)}
          {call.status === 'ended' && length && <> · {length}</>}
          {call.outcome === 'not_client' && <> · {t('calls.notClient')}</>}
          {call.ticketNumber && (
            <>
              {' · '}
              <Link href={`/agent/tickets/SUP-${call.ticketNumber}`} className={link}>
                SUP-{call.ticketNumber}
              </Link>
            </>
          )}
          {who && (
            <>
              {' · '}
              {who} ({c('org.callUnconfirmed')})
            </>
          )}
        </>
      ),
    };
  });
  // Полный список: очередь "Все" с поиском по названию организации (поиск очереди находит обращения по организации).
  const allTickets = orgName.trim().length >= 3 ? `/agent/queues?${new URLSearchParams({ queue: 'all', q: orgName.trim().slice(0, 200) }).toString()}` : null;

  return (
    <>
      <div className="grid gap-4 tablet:grid-cols-2">
        <Card data-testid="org-channel-identities">
          <CardHeader className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">{c('org.identitiesTitle')}</h2>
            <p className="text-sm text-secondary-foreground">{c('org.identitiesHint')}</p>
          </CardHeader>
          <CardContent>
            {kinds.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{c('org.identitiesEmpty')}</p>
            ) : (
              <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
                {kinds.map((kind) => (
                  <div key={kind} className="contents" data-identity-count={kind}>
                    <dt className="inline-flex items-center gap-2">
                      <ChannelIcon kind={kind} />
                      {c(`channels.kinds.${kind}`)}
                    </dt>
                    <dd className="text-end font-semibold tabular-nums">{view.identityCounts[kind]}</dd>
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
              <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
                {view.sources.map((row) => (
                  <div key={row.source} className="contents" data-source-count={row.source}>
                    <dt className="inline-flex items-center gap-2">
                      <ChannelIcon kind={row.source} />
                      <span className="inline-block first-letter:uppercase">{t(`ticket.sources.${row.source}`)}</span>
                    </dt>
                    <dd className="text-end font-semibold tabular-nums">{row.count}</dd>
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
                    {group.status === 'active' || group.status === 'blocked' || group.status === 'closed' ? c(`org.groupStates.${group.status}`) : group.status}
                    {' · '}
                    {group.lastInboundOn ? c('org.lastInbound', { time: d.dateTime(group.lastInboundOn) }) : c('org.lastInboundNone')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card data-testid="org-channel-feed">
        <CardHeader className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">{c('org.feedTitle')}</h2>
          <p className="text-sm text-secondary-foreground">
            {view.callsShown ? c('org.feedHint', { tickets: HISTORY_TICKETS, calls: HISTORY_CALLS }) : c('org.feedHintNoCalls', { tickets: HISTORY_TICKETS })}
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {items.length === 0 ? <p className="text-sm text-secondary-foreground">{c('org.feedEmpty')}</p> : <HistoryFeed items={items} label={c('org.feedTitle')} />}
          {items.length > 0 && (view.ticketsMore || allTickets) && (
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {view.ticketsMore && <span className="text-secondary-foreground">{c('org.feedMore')}</span>}
              {allTickets && (
                <Link href={allTickets} className={link}>
                  {c('org.feedAll')}
                </Link>
              )}
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
