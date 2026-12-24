import { CalendarClock, Mail, Settings2, ShieldCheck, ShieldMinus, UserRound } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { formatDate, formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import type { StaffInvitationRow, StaffRow } from '@/modules/hdu/api';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { TableFrame, Td } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { wholeListFooter } from '@/ui/components/list-footer';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { resendInvitationAction } from './actions';
import { directoryFields, staffHref, type Filters } from './directory';

const head = 'px-2 py-2 text-start font-semibold text-secondary-foreground first:ps-4';
const rowClass = 'grid min-w-0 gap-2 border-b border-border p-3 last:border-b-0 laptop:table-row laptop:h-row';
const tableClass = 'block w-full text-sm laptop:table';
const headerClass = 'sr-only laptop:not-sr-only laptop:border-b laptop:border-border laptop:bg-card-soft';

function Cell({ label, children, className }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <Td role="cell" className={cn('flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 wrap-anywhere max-laptop:h-auto max-laptop:p-0 laptop:table-cell laptop:px-2 laptop:py-2 laptop:first:ps-4 laptop:last:pe-3', className)}>
      {label && <span aria-hidden className="text-caption text-muted-foreground laptop:hidden">{label}</span>}
      {children}
    </Td>
  );
}

export function FilterInputs({ filters }: { filters: Filters }) {
  return Object.entries(directoryFields(filters)).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);
}

export function StaffBadge({ name }: { name: string }) {
  const initials = name.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join('');
  return (
    <span aria-hidden className="inline-flex size-9 shrink-0 items-center justify-center rounded-chip bg-selected text-caption font-semibold text-selected-foreground uppercase">
      {initials || <UserRound className="size-4" />}
    </span>
  );
}

export function FactorState({ enabled, label }: { enabled: boolean; label: string }) {
  const Icon = enabled ? ShieldCheck : ShieldMinus;
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <Icon aria-hidden className={cn('size-4 shrink-0', enabled ? 'text-label-teal-fg' : 'text-muted-foreground')} />
      {label}
    </span>
  );
}

export async function StaffRecords({ people, invites, roles, away, filters, selectedId, context }: {
  people: StaffRow[];
  invites: StaffInvitationRow[];
  roles: Record<string, string>;
  away: ReadonlyMap<string, string>;
  filters: Filters;
  selectedId?: string;
  context: string;
}) {
  const t = await getTranslations('agent.settings.staff');
  const locale = (await getLocale()) as Locale;
  if (!people.length && !invites.length) {
    const pending = filters.scope === 'pending' && !filters.find && !filters.byRole;
    return (
      <Card>
        <EmptyState title={t(pending ? 'directory.noPending' : 'directory.empty')} text={t(pending ? 'directory.inviteHere' : 'directory.hint')} />
      </Card>
    );
  }
  const footer = people.length ? await wholeListFooter(people.length) : null;
  return (
    <>
      {people.length > 0 && (
        <TableFrame label={t('title')} footer={footer}>
          <table role="table" data-staff-table="" className={tableClass}>
            <thead role="rowgroup" className={headerClass}>
              <tr role="row">
                <th role="columnheader" scope="col" className={head}>{t('directory.person')}</th>
                <th role="columnheader" scope="col" className={head}>{t('columns.role')}</th>
                <th role="columnheader" scope="col" className={head}>{t('columns.secondFactor')}</th>
                <th role="columnheader" scope="col" className={head}>{t('columns.state')}</th>
                <th role="columnheader" scope="col" className={head}><span className="sr-only">{t('columns.actions')}</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="block laptop:table-row-group">
              {people.map((row) => {
                const until = away.get(row.userId);
                return (
                  <tr role="row" key={row.userId} data-staff={row.userId} className={cn(rowClass, row.userId === selectedId ? 'bg-selected' : 'laptop:hover:bg-card-soft')}>
                    <Cell className="laptop:w-2/5">
                      <div className="flex min-w-0 items-center gap-2">
                        <StaffBadge name={row.name} />
                        <div className="min-w-0">
                          {row.isSelf ? (
                            <span className="font-semibold">{row.name} <span className="text-caption text-muted-foreground">{t('self')}</span></span>
                          ) : (
                            <Link href={staffHref(filters, { user: row.userId })} prefetch={false} data-row-link=""
                              className="rounded-control font-semibold text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                              {row.name}
                            </Link>
                          )}
                          <span className="block text-caption text-secondary-foreground">{row.email}</span>
                        </div>
                      </div>
                    </Cell>
                    <Cell label={t('columns.role')} className="laptop:w-1/5">
                      <span className="font-medium">{roles[row.role] ?? row.role}</span>
                      {row.isLead && <span className="block text-caption font-medium text-label-purple-fg">{t('lead')}</span>}
                    </Cell>
                    <Cell label={t('columns.secondFactor')}>
                      <FactorState enabled={row.hasSecondFactor} label={t(`secondFactor.${row.hasSecondFactor ? 'on' : 'off'}`)} />
                    </Cell>
                    <Cell label={t('columns.state')}>
                      <StatusLabel tone={row.state === 'active' ? 'green' : 'gray'}>{t(`states.${row.state}`)}</StatusLabel>
                      {until && (
                        <span data-staff-away-label="" className="mt-1 flex items-center gap-1 text-caption font-medium text-label-orange-fg">
                          <CalendarClock aria-hidden className="size-4 shrink-0" />
                          {t('away.label', { date: formatDate(new Date(until + 'T00:00:00Z'), locale, 'UTC') })}
                        </span>
                      )}
                    </Cell>
                    <Cell>
                      {!row.isSelf && (
                        <form method="get" className="flex w-full justify-end">
                          <FilterInputs filters={filters} />
                          <input type="hidden" name="user" value={row.userId} />
                          <SubmitButton variant="secondary" size="small" className="w-full laptop:w-auto" aria-label={t('directory.actionsFor', { name: row.name, email: row.email })}>
                            <Settings2 className="size-4 laptop:hidden desktop:block" aria-hidden />{t('manage')}
                          </SubmitButton>
                        </form>
                      )}
                    </Cell>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableFrame>
      )}
      {invites.length > 0 && (
        <Card data-invitations="" className="min-w-0">
          <div className="flex flex-col gap-1 px-4 py-3">
            <SectionTitle className="flex items-center gap-2">
              <Mail aria-hidden className="size-4 text-label-orange-fg" />{t('invitationsTitle')} ({invites.length})
            </SectionTitle>
            <p className="text-sm text-secondary-foreground">{t('directory.invitesHint')}</p>
          </div>
          <table role="table" aria-label={t('invitationsTitle')} className={tableClass}>
            <thead role="rowgroup" className={headerClass}>
              <tr role="row">
                <th role="columnheader" scope="col" className={head}>{t('invitationColumns.email')}</th>
                <th role="columnheader" scope="col" className={head}>{t('invitationColumns.role')}</th>
                <th role="columnheader" scope="col" className={head}>{t('invitationColumns.expiresOn')}</th>
                <th role="columnheader" scope="col" className={head}>{t('invitationColumns.state')}</th>
                <th role="columnheader" scope="col" className={head}><span className="sr-only">{t('columns.actions')}</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="block laptop:table-row-group">
              {invites.map((invitation) => (
                <tr role="row" key={invitation.invitationId} className={rowClass}>
                  <Cell className="font-medium">{invitation.email}</Cell>
                  <Cell label={t('invitationColumns.role')}>{roles[invitation.role]}</Cell>
                  <Cell label={t('invitationColumns.expiresOn')}>{formatDateTime(invitation.expiresOn, locale)}</Cell>
                  <Cell label={t('invitationColumns.state')}><StatusLabel tone="orange">{t('waiting')}</StatusLabel></Cell>
                  <Cell>
                    <div data-invitation-actions="" className="flex flex-wrap gap-2 laptop:justify-end">
                      <form action={resendInvitationAction.bind(null, context)}>
                        <input type="hidden" name="invitationId" value={invitation.invitationId} />
                        <SubmitButton variant="secondary" size="small" aria-label={t('resendFor', { email: invitation.email })}>{t('resend')}</SubmitButton>
                      </form>
                      <form method="get">
                        <FilterInputs filters={filters} />
                        <input type="hidden" name="revoke" value={invitation.invitationId} />
                        <SubmitButton variant="ghost" size="small" aria-label={t('revokeFor', { email: invitation.email })}>{t('revoke')}</SubmitButton>
                      </form>
                    </div>
                  </Cell>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
