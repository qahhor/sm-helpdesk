import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { HISTORY_TICKETS, ticketsOfOrg } from '@/modules/hdt/api/history';
import type { StaffContext } from '@/modules/hdu/api';
import { ChannelIcon } from '@/ui/agent/ChannelIcon';
import { Card } from '@/ui/components/card';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { TicketRef } from '@/ui/components/TicketRef';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';

// Вкладка "Обращения" карточки организации (план U1, шаг U1-6; аудит 08.12.2026, Н-16 и Р-7; решение 0306): последние
// обращения организации свежими сверху тем же сервисом, что лента "Все каналы" (ticketsOfOrg, под актором сотрудника и
// политиками RLS). Полный список: очередь "Все" с отбором по организации.

export async function OrgTickets({ staff, orgId }: { staff: StaffContext; orgId: string }) {
  const t = await getTranslations('agent');
  const c = await getTranslations('agent.clientCard.tickets');
  const d = await getDates();
  const { rows, hasMore } = await ticketsOfOrg(staff, orgId);
  // Все обращения организации отбором org очереди "Все" (HDT2, И17): поиск по названию находил и чужие обращения,
  // в тексте которых есть это название, и не находил короткие названия.
  const all = `/agent/queues?${new URLSearchParams({ queue: 'all', org: orgId }).toString()}`;
  if (rows.length === 0)
    return (
      <Card>
        <EmptyState title={c('empty')} text={t('orgs.ticketsEmptyText')} />
      </Card>
    );
  return (
    <div className="flex flex-col gap-3" data-testid="org-tickets">
      <TableFrame label={t('orgs.ticketsCaption')}>
        <Table>
          <caption className="sr-only">{t('orgs.ticketsCaption')}</caption>
          <THead>
            <tr>
              <Th>{c('columns.number')}</Th>
              <Th>{c('columns.title')}</Th>
              <Th>{c('columns.status')}</Th>
              <Th>{c('columns.source')}</Th>
              <Th>{c('columns.created')}</Th>
            </tr>
          </THead>
          <tbody>
            {rows.map((ticket) => (
              <Tr key={ticket.number}>
                <Td>
                  <TicketRef number={ticket.number} />
                </Td>
                <Td className="min-w-48 break-words">{ticket.title}</Td>
                <Td>
                  <TicketStatusLabel status={ticket.status} label={t(`queues.statuses.${ticket.status}`)} />
                </Td>
                <Td>
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    <ChannelIcon kind={ticket.source} />
                    {t(`ticket.sources.${ticket.source}`)}
                  </span>
                </Td>
                <Td className="whitespace-nowrap">{d.dateTime(ticket.createdOn)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableFrame>
      {(hasMore || all) && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {hasMore && <span className="text-secondary-foreground">{c('limit', { count: HISTORY_TICKETS })}</span>}
          {all && (
            <Link href={all} className="font-medium text-link underline-offset-2 hover:underline" data-testid="org-all-tickets">
              {c('all')}
            </Link>
          )}
        </p>
      )}
    </div>
  );
}
