import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { ContactPanel } from '../../../../contacts/ContactPanel';
import { LabSummary } from '../../../../contacts/ContactLab';
import { HISTORY_CALLS, personCard } from '@/modules/hdh/api/history';
import { HISTORY_TICKETS } from '@/modules/hdt/api/history';
import { requireStaffActor } from '@/modules/hdu/api';
import { ChannelIcon } from '@/ui/agent/ChannelIcon';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { TicketRef } from '@/ui/components/TicketRef';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { Table, THead, Th, Tr } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.clientCard.title');

// Карточка клиента, человека (веха C7; CH-52, CH-07; ТЗ 19.14; план C7, решения 10, 12, 13; решение 0274): его
// каналы, последние обращения и звонки. Видят все сотрудники-люди, как карточку организации; блок звонков только
// роли линии. Человек и организация берутся из адреса и проверяются сервисом: чужой для организации человек и
// негодный адрес дают "не найдено". Номер телефона частично, идентификатор Telegram не выводится. Открытие карточки
// в журнал аудита не пишется; данные не кешируются.

const cell = 'px-3 py-2';
const link = 'font-medium text-link underline-offset-2 hover:underline';

const duration = (s: number | null) => (s === null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

export default async function PersonCardPage({ params }: PageProps<'/[locale]/agent/organizations/[orgId]/members/[userId]'>) {
  const staff = await requireStaffActor();
  const { orgId, userId } = await params;
  const card = await personCard(staff, { orgId, userId });
  if (!card) notFound();
  const { org, person } = card;
  const hasConfirmed = card.calls?.some((call) => call.confirmed);
  const t = await getTranslations('agent');
  const c = await getTranslations('agent.clientCard');
  const d = await getDates();
  // Полный список: очередь "Все" с поиском по имени (поиск очереди находит обращения по автору).
  const allTickets = person.name.trim().length >= 3 ? `/agent/queues?${new URLSearchParams({ queue: 'all', q: person.name.trim().slice(0, 200) }).toString()}` : null;

  return (
    <>
      <PageHeader
        title={person.name}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          // У служебной организации своей карточки нет: путь ведёт в очередь "Неопознанные".
          ...(org.isService
            ? [{ label: c('unidentified'), href: '/agent/queues/unidentified' }]
            : [
                { label: t('orgs.title'), href: '/agent/organizations' },
                { label: org.name, href: `/agent/organizations/${org.orgId}` },
              ]),
          { label: person.name },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm tablet:grid-cols-4" aria-label={c('person.summary')} data-testid="person-summary">
        <dt className="text-secondary-foreground">{c('person.org')}</dt>
        <dd>
          {org.isService ? (
            org.name
          ) : (
            <Link href={`/agent/organizations/${org.orgId}?tab=channels`} className={link}>
              {org.name}
            </Link>
          )}
        </dd>
        <dt className="text-secondary-foreground">{c('person.role')}</dt>
        <dd>{t(`orgs.roles.${person.role}`)}</dd>
        <dt className="text-secondary-foreground">{c('person.state')}</dt>
        <dd>{t(`orgs.memberStates.${person.state}`)}</dd>
        <dt className="text-secondary-foreground">{c('person.source')}</dt>
        <dd>{t(`orgs.sources.${person.source}`)}</dd>
        <dt className="text-secondary-foreground">{c('person.email')}</dt>
        <dd className="break-all">{person.email ?? <span className="text-secondary-foreground">{c('person.emailNone')}</span>}</dd>
      </dl>
      {!org.isService && (
        <Link className={link} href={`/agent/organizations/${org.orgId}?tab=channels&person=${person.userId}#history`}>
          {t('ccTimeline.history')}
        </Link>
      )}
      {org.isService && <p className="text-sm text-secondary-foreground">{c('person.guest')}</p>}
      {!org.isService && person.state === 'active' && <>
        <ContactPanel staff={staff} orgId={org.orgId} personId={person.userId} />
        <LabSummary ctx={staff} orgId={org.orgId} personId={person.userId} />
      </>}
      {person.pendingMerge && (
        <Alert tone="info" data-testid="person-pending-merge">
          {c('person.pendingMerge')}
        </Alert>
      )}

      <Card className="relative min-w-0 overflow-x-auto" data-testid="person-channels">
        <CardHeader>
          <h2 className="text-base font-semibold">{c('channels.title')}</h2>
        </CardHeader>
        {person.identities.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{c('channels.empty')}</p>
          </CardContent>
        ) : (
          <Table>
            <caption className="sr-only">{c('channels.caption')}</caption>
            <THead>
              <tr>
                <Th>{c('channels.columns.kind')}</Th>
                <Th>{c('channels.columns.who')}</Th>
                <Th>{c('channels.columns.verified')}</Th>
                <Th>{c('channels.columns.since')}</Th>
              </tr>
            </THead>
            <tbody>
              {person.identities.map((identity) => (
                <tr key={`${identity.kind}-${identity.verifiedOn.toISOString()}`} className="border-b border-border last:border-b-0" data-identity={identity.kind}>
                  <td className={cell}>
                    <span className="inline-flex items-center gap-2">
                      <ChannelIcon kind={identity.kind} />
                      {c(`channels.kinds.${identity.kind}`)}
                    </span>
                  </td>
                  <td className={`${cell} tabular-nums wrap-anywhere`}>
                    {identity.label ?? <span className="text-secondary-foreground">{c('channels.noLabel')}</span>}
                    {identity.isBlocked && <span className="block text-xs text-secondary-foreground">{c('channels.blocked')}</span>}
                  </td>
                  <td className={cell}>{c(`channels.verified.${identity.verified}`)}</td>
                  <td className={`${cell} whitespace-nowrap`}>{d.date(identity.verifiedOn)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card className="relative min-w-0 overflow-x-auto" data-testid="person-tickets">
        <CardHeader className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">{c('tickets.title')}</h2>
          <p className="text-sm text-secondary-foreground">{c('tickets.hint')}</p>
        </CardHeader>
        {card.tickets.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{c('tickets.empty')}</p>
          </CardContent>
        ) : (
          <Table>
            <caption className="sr-only">{c('tickets.caption')}</caption>
            <THead>
              <tr>
                <Th>{c('tickets.columns.number')}</Th>
                <Th>{c('tickets.columns.title')}</Th>
                <Th>{c('tickets.columns.source')}</Th>
                <Th>{c('tickets.columns.status')}</Th>
                <Th>{c('tickets.columns.created')}</Th>
              </tr>
            </THead>
            <tbody>
              {card.tickets.map((ticket) => (
                <Tr key={ticket.number} data-ticket-source={ticket.source}>
                  <td className={`${cell} whitespace-nowrap`}>
                    <TicketRef number={ticket.number} />
                  </td>
                  <td className={`${cell} min-w-48 wrap-anywhere`}>{ticket.title}</td>
                  <td className={cell}>
                    <span className="inline-flex items-center gap-2">
                      <ChannelIcon kind={ticket.source} />
                      {t(`ticket.sources.${ticket.source}`)}
                    </span>
                  </td>
                  <td className={cell}>
                    <TicketStatusLabel status={ticket.status} label={t(`queues.statuses.${ticket.status}`)} />
                  </td>
                  <td className={`${cell} whitespace-nowrap`}>{d.dateTime(ticket.createdOn)}</td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
        {(card.ticketsMore || allTickets) && card.tickets.length > 0 && (
          <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-3 text-sm">
            {card.ticketsMore && <span className="text-secondary-foreground">{c('tickets.limit', { count: HISTORY_TICKETS })}</span>}
            {allTickets && (
              <Link href={allTickets} className={link} data-testid="person-all-tickets">
                {c('tickets.all')}
              </Link>
            )}
          </CardContent>
        )}
      </Card>

      {/* Звонки: только роли линии (план C7, решение 10). Остальным сервис их не отдаёт, блока нет. */}
      {card.calls && (
        <Card className="relative min-w-0 overflow-x-auto" data-testid="person-calls">
          <CardHeader className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">{c('calls.title')}</h2>
            {!hasConfirmed && <p className="text-sm text-secondary-foreground">{c('calls.unconfirmed')}</p>}
          </CardHeader>
          {card.calls.length === 0 ? (
            <CardContent>
              <p className="text-sm text-secondary-foreground">{c('calls.empty')}</p>
            </CardContent>
          ) : (
            <Table>
              <caption className="sr-only">{c('calls.caption')}</caption>
              <THead>
                <tr>
                  <Th>{t('calls.columns.time')}</Th>
                  <Th>{t('calls.columns.direction')}</Th>
                  <Th>{t('calls.columns.number')}</Th>
                  <Th>{t('calls.columns.status')}</Th>
                  <Th>{t('calls.columns.duration')}</Th>
                  <Th>{t('calls.columns.ticket')}</Th>
                </tr>
              </THead>
              <tbody>
                {card.calls.map((call) => (
                  <Tr key={call.callId} data-call-status={call.status}>
                    <td className={`${cell} whitespace-nowrap`}>{d.dateTime(call.startedOn)}</td>
                    <td className={cell}>
                      <span className="inline-flex items-center gap-2">
                        <ChannelIcon kind={call.status === 'missed' ? 'missed' : 'call'} />
                        {t(`calls.direction.${call.direction}`)}
                      </span>
                    </td>
                    <td className={`${cell} whitespace-nowrap tabular-nums`}>{call.number ?? t('calls.hidden')}</td>
                    <td className={cell}>
                      {t(`calls.status.${call.status}`)}
                      {call.confirmed && <span className="text-muted-foreground"> · {t('ccCard.confirmed')}</span>}
                      {!call.confirmed && hasConfirmed && <span className="text-muted-foreground"> · {c('org.callUnconfirmed')}</span>}
                      {call.outcome === 'not_client' && <span className="text-muted-foreground"> · {t('calls.notClient')}</span>}
                    </td>
                    <td className={`${cell} tabular-nums`}>{duration(call.durationS)}</td>
                    <td className={cell}>
                      {call.ticketNumber && (
                        <TicketRef number={call.ticketNumber} />
                      )}
                    </td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
          {card.callsMore && (
            <CardContent className="pt-3 text-sm text-secondary-foreground">{c('calls.limit', { count: HISTORY_CALLS })}</CardContent>
          )}
        </Card>
      )}
    </>
  );
}
