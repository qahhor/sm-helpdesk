import { BookUser, TicketPlus } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { personCard } from '@/modules/hdh/api/history';
import { orgTimeline } from '@/modules/hdh/api/timeline';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { RecordPage } from '@/ui/components/RecordPage';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Tabs } from '@/ui/components/Tabs';
import { ContactPanel } from '../../../../contacts/ContactPanel';
import { LabSummary } from '../../../../contacts/ContactLab';
import { ticketWriters } from '../../../desk';
import { Timeline } from '../../OrgChannels';
import { TicketHistory } from '../../OrgTickets';
import { MemberContacts } from './MemberContacts';
import { MemberCalls } from './MemberCalls';
import { memberHistory, memberNav } from './member-desk';

export const generateMetadata = localizedTitle('agent.clientCard.title');

// C7, CH-52, CH-07. Принадлежность к организации, маски каналов и видимость звонков проверяет сервис.
export default async function PersonCardPage({ params, searchParams }: PageProps<'/[locale]/agent/organizations/[orgId]/members/[userId]'>) {
  const staff = await requireStaffActor();
  const { orgId, userId } = await params;
  const card = await personCard(staff, { orgId, userId });
  if (!card) notFound();
  const { org, person, calls, tickets } = card;
  const [t, c, d, query] = await Promise.all([
    getTranslations('agent'), getTranslations('agent.clientCard'), getDates(), searchParams,
  ]);
  const nav = memberNav(org.orgId, person.userId, query);
  const requested = firstParam(query.tab);
  const tab = requested === 'history' && !org.isService ? 'history' : requested === 'calls' && calls ? 'calls' : 'tickets';
  const timeline = tab === 'history' ? await orgTimeline(staff, org.orgId, memberHistory(person.userId, query), d.timeZone) : null;
  const active = person.state === 'active';
  const canCreate = active && org.activeClient && ticketWriters.has(staff.actor.staffRole);
  const missed = calls?.filter(call => call.status === 'missed').length;
  return (
    <RecordPage
      title={<span id="profile" tabIndex={-1} className="scroll-mt-28">{person.name}</span>}
      breadcrumbs={[
        { label: t('home.title'), href: '/agent' },
        ...(org.isService
          ? [{ label: c('unidentified'), href: '/agent/queues/unidentified' }]
          : [{ label: t('orgs.title'), href: nav.listHref }, { label: org.name, href: nav.people }]),
        { label: person.name },
      ]}
      breadcrumbsLabel={t('breadcrumbs')}
      labels={<>
        <StatusLabel tone={active ? 'green' : 'gray'}>{t(`orgs.memberStates.${person.state}`)}</StatusLabel>
        <span>{t(`orgs.roles.${person.role}`)}</span>
        <span aria-hidden>·</span><span>{c('person.source')} · {t(`orgs.sources.${person.source}`)}</span>
        {!!missed && tab !== 'calls' && <Link className="hover:underline" href={nav.href('calls', 'missed')}>
          <StatusLabel tone="danger">{t('calls.filters.missed')} · {missed}{card.callsMore ? '+' : ''}</StatusLabel>
        </Link>}
        <a href="#contacts" className="inline-flex min-h-control-small items-center gap-1 font-medium text-link laptop:hidden">
          <BookUser aria-hidden className="size-4" />{c('desk.contacts')}
        </a>
      </>}
      action={canCreate && (
        <Link href={`/agent/tickets/new?org=${org.orgId}&author=${person.userId}`} className={buttonVariants({ variant: 'primary' })} data-testid="person-new-ticket">
          <TicketPlus aria-hidden className="size-4" />{t('newTicket.open')}
        </Link>
      )}
      tabs={<Tabs label={c('desk.sections')} current={tab} items={[
        { key: 'tickets', label: c('tickets.title'), href: nav.href('tickets') },
        ...(calls ? [{ key: 'calls', label: c('calls.title'), href: nav.href('calls') }] : []),
        ...(!org.isService ? [{ key: 'history', label: t('orgs.record.viewHistory'), href: nav.href('history') }] : []),
      ]} />}
      notices={<>
        {org.isService && <Alert tone="info">{c('person.guest')}</Alert>}
        {person.pendingMerge && <Alert tone="info" data-testid="person-pending-merge">{c('person.pendingMerge')}</Alert>}
      </>}
      asideLabel={c('person.summary')}
      aside={<>
        <MemberContacts person={person} org={org} nav={nav} />
        {!org.isService && active && <ContactPanel staff={staff} orgId={org.orgId} personId={person.userId} />}
        {tab === 'tickets' && calls && <MemberCalls nav={nav} calls={calls} more={card.callsMore} compact />}
        {!org.isService && active && <LabSummary ctx={staff} orgId={org.orgId} personId={person.userId} />}
      </>}
    >
      {tab === 'tickets' && (
        <TicketHistory staff={staff} orgId={org.orgId} userId={person.userId} isService={org.isService} rows={tickets} hasMore={card.ticketsMore} />
      )}
      {tab === 'calls' && calls && <MemberCalls nav={nav} calls={calls} more={card.callsMore} filter={firstParam(query.filter)} />}
      {tab === 'history' && (timeline
        ? <Timeline orgId={org.orgId} list={nav.list} member={nav} view={timeline} />
        : <Alert tone="info">{t('ccTimeline.invalid')} <Link className="text-link underline" href={nav.href('history')}>{t('ccw.reset')}</Link></Alert>)}
    </RecordPage>
  );
}
