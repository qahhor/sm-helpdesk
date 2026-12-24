import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { TICKET_SOURCES, TICKET_STATUSES } from '@/modules/hdt/api';
import { type HistoryTicket, ticketHistoryCursor, ticketsOfOrg } from '@/modules/hdt/api/history';
import type { StaffContext } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { RecentTickets } from './RecentTickets';
import { ticketRow } from './ticket-filter';

export async function OrgTickets({ staff, orgId }: { staff: StaffContext; orgId: string }) {
  return <TicketHistory staff={staff} orgId={orgId} {...await ticketsOfOrg(staff, orgId)} />;
}

export async function TicketHistory({ staff, orgId, userId, isService, rows, hasMore }: {
  staff: StaffContext; orgId: string; userId?: string; isService?: boolean; rows: HistoryTicket[]; hasMore: boolean;
}) {
  const [t, c, d, common, search] = await Promise.all([
    getTranslations('agent'), getTranslations('agent.clientCard.tickets'), getDates(), getTranslations('common'), getTranslations('quickSearch'),
  ]);
  const options = {
    status: Object.fromEntries(TICKET_STATUSES.map(key => [key, t(`queues.statuses.${key}`)])),
    source: Object.fromEntries(TICKET_SOURCES.map(key => [key, t(`ticket.sources.${key}`)])),
  };
  const next = hasMore ? ticketHistoryCursor(staff, { orgId, userId }, rows.at(-1)!) : undefined;
  return (
    <Card className="@container min-w-0" data-search-scope="" data-testid={userId ? 'person-tickets' : 'org-tickets'}>
      <RecentTickets key={orgId + (userId ?? '')} orgId={orgId} userId={userId} options={options}
        initial={{ rows: rows.map(row => ticketRow(row, d)), next }} labels={{
          heading: t('orgs.record.recent'), hint: userId ? c('hint') : '',
          queue: isService ? '' : userId ? t('clientCard.desk.queue') : t('orgs.record.allTickets'),
          search: t('orgs.record.ticketFind'), states: t('orgs.record.ticketStates'), sources: t('orgs.record.sources'),
          reset: common('list.resetFilters'), empty: userId ? t('clientCard.desk.noTickets') : t('orgs.record.empty'),
          caption: userId ? c('caption') : t('orgs.ticketsCaption'),
          title: c('columns.title'), status: c('columns.status'), created: c('columns.created'),
          more: search('more'), count: search('count'), loading: search('loading'), retry: search('retry'),
          rate: t('keys.palette.rate'), failed: t('keys.palette.failed'), short: t('queues.searchTooShort'),
        }}>
        {!rows.length && (userId ? <CardContent className="text-sm text-secondary-foreground">{c('empty')}</CardContent>
          : <EmptyState title={c('empty')} text={t('orgs.ticketsEmptyText')} />)}
      </RecentTickets>
    </Card>
  );
}
