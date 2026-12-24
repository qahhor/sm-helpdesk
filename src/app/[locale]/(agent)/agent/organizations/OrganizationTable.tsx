import { Building2, ChevronRight, TicketPlus, Users } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { listOrganizations } from '@/modules/hdu/api';
import { cn } from '@/ui/cn';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { listFooter } from '@/ui/components/list-footer';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { orgTabHref } from './[orgId]/tabs';
import { withOrgList } from './desk';

type Props = {
  items: Awaited<ReturnType<typeof listOrganizations>>['items'];
  listHref: string;
  canWrite: boolean;
  range: { from: number; to: number; total: number };
};
const cell = '@max-4xl:h-auto @max-4xl:p-0';
const link = 'inline-flex min-h-control-small items-center gap-1.5 rounded-control text-sm font-semibold text-link underline-offset-2 hover:underline';

export async function OrganizationTable({ items, listHref, canWrite, range }: Props) {
  const s = await getTranslations('agent.orgs');
  const t = await getTranslations('agent.orgs.desk');
  const ticket = await getTranslations('agent.newTicket');
  return (
    <TableFrame label={s('title')} className="@container" footer={await listFooter(range)}>
      <Table data-orgs-table="" className="@max-4xl:block">
        <caption className="sr-only">{s('title')}</caption>
        <THead className="@max-4xl:sr-only">
          <tr>
            <Th>{t('org')}</Th>
            <Th>{s('server')}</Th>
            <Th>{s('category')}</Th>
            <Th>{s('members')}</Th>
            <Th>{s('state')}</Th>
            <Th className="text-end">{t('actions')}</Th>
          </tr>
        </THead>
        <tbody className="@max-4xl:block">
          {items.map(org => {
            const card = withOrgList(orgTabHref(org.orgId, 'tickets'), listHref);
            const members = withOrgList(orgTabHref(org.orgId, 'people'), listHref);
            const active = org.state === 'active';
            const write = canWrite && active && org.memberCount > 0;
            return (
              <Tr key={org.orgId} data-org={org.orgId}
                className="@max-4xl:flex @max-4xl:flex-wrap @max-4xl:items-center @max-4xl:gap-x-3 @max-4xl:gap-y-2 @max-4xl:p-3">
                <Td className={cn(cell, 'min-w-0 @max-4xl:w-full @4xl:w-1/4 @6xl:w-1/3')}>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={cn('inline-flex size-control-small shrink-0 items-center justify-center rounded-control',
                      active ? 'bg-selected text-selected-foreground' : 'bg-card-soft text-muted-foreground')}>
                      <Building2 aria-hidden className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <Link href={card} prefetch={false} className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline">{org.name}</Link>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs wrap-anywhere text-secondary-foreground tabular-nums">
                        {org.companyId && <span>{t('id', { value: org.companyId })}</span>}
                        {org.inn && <span>{s('inn')} {org.inn}</span>}
                      </div>
                    </div>
                  </div>
                </Td>
                <Td className={cn(cell, 'min-w-0 wrap-anywhere text-secondary-foreground @max-4xl:text-xs @4xl:w-1/4 @6xl:w-1/5')}>
                  <span className="sr-only">{s('server')} </span>{org.serverName}
                </Td>
                <Td className={cell}>
                  {org.category ? (
                    <span className="inline-flex items-center rounded-chip bg-card-soft px-2 py-0.5 text-xs font-semibold">
                      <span className="me-1 @4xl:sr-only">{s('category')}</span>{org.category}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground"><span className="@4xl:sr-only">{t('none')}</span><span aria-hidden className="@max-4xl:hidden">-</span></span>
                  )}
                </Td>
                <Td className={cn(cell, '@max-4xl:order-4')}>
                  {org.memberCount > 0 ? (
                    <Link href={members} prefetch={false} title={t('openPeople')} className={cn(link, 'flex-wrap gap-y-0 tabular-nums @4xl:max-w-40')}>
                      <Users aria-hidden className="size-4" /><span className="sr-only">{s('members')} </span>{org.memberCount}
                      {active && !org.hasAdmin && <span className="text-xs font-medium text-label-orange-fg @4xl:whitespace-nowrap">{t('noAdmin')}</span>}
                    </Link>
                  ) : <span className="text-xs text-secondary-foreground">{t('empty')}</span>}
                </Td>
                <Td className={cn(cell, '@max-4xl:order-3')}>
                  <StatusLabel tone={active ? 'green' : 'gray'}>{s(`states.${org.state}`)}</StatusLabel>
                </Td>
                <Td className={cn(cell, 'text-end @max-4xl:order-5 @max-4xl:ms-auto')}>
                  {write ? (
                    <Link href={`/agent/tickets/new?org=${org.orgId}`} prefetch={false} className={cn(link, 'px-2 hover:bg-selected')} title={ticket('open')}>
                      <TicketPlus aria-hidden className="size-4" />{t('newTicket')}
                    </Link>
                  ) : org.memberCount === 0 ? (
                    <Link href={members} prefetch={false} className={link}>{s('members')}<ChevronRight aria-hidden className="size-4" /></Link>
                  ) : (
                    <Link href={card} prefetch={false} className={link}>{t('open')}<ChevronRight aria-hidden className="size-4" /></Link>
                  )}
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </TableFrame>
  );
}
