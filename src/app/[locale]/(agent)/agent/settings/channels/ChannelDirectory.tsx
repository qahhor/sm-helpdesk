import { FlaskConical, Globe, MessageCircle, Pencil, Phone, Search, Send, Trash2, Users } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import type { AccountCheck, AccountRow, GroupSummary } from '@/modules/hdh/api/accounts';
import type { AccountProfile } from '@/modules/hdh/api/widgets';
import { cn } from '@/ui/cn';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { setChannelStatusAction, setPrimaryChannelAction } from './actions';
import { CHANNELS, channelDirectory, type ChannelFilters, channelHref, channelQuery, KIND_TAB, needsReview, VIEWS } from './directory';

const ICONS = { telegram_bot: Send, whatsapp_number: MessageCircle, webchat_site: Globe, pbx: Phone, test: FlaskConical };

export function FilterInputs({ filters }: { filters: ChannelFilters }) {
  return <>
    {filters.find && <input type="hidden" name="find" value={filters.find} />}
    {filters.kind && <input type="hidden" name="kind" value={filters.kind} />}
    {filters.state !== 'all' && <input type="hidden" name="state" value={filters.state} />}
  </>;
}

export async function ChannelDirectory({ accounts, profiles, groups, filters }: {
  accounts: AccountRow[];
  profiles: Map<string, AccountProfile>;
  groups: GroupSummary;
  filters: ChannelFilters;
}) {
  const c = await getTranslations('agent.settings.channels');
  const lines = await getTranslations('agent.ticket.lines');
  const common = await getTranslations('common');
  const d = await getDates();
  const format = await getFormatter();
  const money = (usd: number) => format.number(usd, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
  const kinds = [...new Set(accounts.map(row => row.kind))];
  const profileText = (profile: AccountProfile) => c('profile.summary', {
    purpose: c(`profile.purposes.${profile.purpose}`), queue: lines(profile.queue),
  });
  const { rows, counts } = channelDirectory(accounts, filters, account => {
    const profile = profiles.get(account.accountId);
    return [account.name, c(`kinds.${account.kind}`), profile ? profileText(profile) : '', account.isPrimary ? c('primary') : ''];
  });
  const filtered = Boolean(channelQuery(filters));
  const hidden = <FilterInputs filters={filters} />;
  const rowStyle = 'grid grid-cols-2 items-start gap-3 p-3 text-sm wrap-anywhere @max-4xl:[&>td]:h-auto @max-4xl:[&>td]:p-0 @4xl:table-row @4xl:p-0';
  const cellTitle = 'mb-1 block text-caption text-secondary-foreground @4xl:hidden';
  const iconStyle = 'inline-flex size-9 shrink-0 items-center justify-center rounded-control bg-selected text-selected-foreground';
  return (
    <>
      <Card className="@container grid min-w-0 gap-3 p-3 tablet:p-4">
        <nav aria-label={c('ui.scope')} className="flex flex-wrap gap-1">
          {VIEWS.map(state => (
            <Link key={state} href={channelHref({ ...filters, state })} scroll={false} aria-current={state === filters.state ? 'page' : undefined}
              className={cn('inline-flex min-h-control items-center gap-2 rounded-control px-2 text-caption font-semibold @md:px-3 @md:text-sm',
                state === filters.state ? 'bg-selected text-selected-foreground' : 'text-secondary-foreground hover:bg-accent')}>
              {c(`ui.${state}`)} <span className="tabular-nums">{counts[state]}</span>
            </Link>
          ))}
        </nav>
        <form data-channel-search="" method="get" aria-label={c('ui.search')} className="grid min-w-0 gap-2 @xl:grid-cols-12">
          {filters.state !== 'all' && <input type="hidden" name="state" value={filters.state} />}
          <div className="relative min-w-0 @xl:col-span-6">
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground" />
            <Input id="list-q" key={filters.find} type="search" name="find" defaultValue={filters.find} className="ps-9"
              data-live-search="" maxLength={100} autoComplete="off" placeholder={c('ui.placeholder')} aria-label={c('ui.search')} />
          </div>
          <div className="flex min-w-0 @xl:col-span-4">
            <Select id="channel-kind" aria-label={c('columns.kind')} key={filters.kind} name="kind" defaultValue={filters.kind}>
              <option value="">{c('ui.kinds')}</option>
              {kinds.map(kind => <option key={kind} value={kind}>{c(`kinds.${kind}`)}</option>)}
              {filters.kind && !kinds.some(kind => kind === filters.kind) && <option value={filters.kind}>{c(`kinds.${filters.kind}`)}</option>}
            </Select>
          </div>
          <SubmitButton variant="secondary" className="h-field @xl:col-span-2">{c('ui.find')}</SubmitButton>
        </form>
        {filters.state === 'review' && <p className="text-sm text-secondary-foreground">{c('ui.reviewHint')}</p>}
        {filtered && rows.length > 0 && <div className="flex flex-wrap items-center gap-3 text-sm">
          <span aria-live="polite" className="text-secondary-foreground">{common('list.count', { shown: rows.length, total: accounts.length })}</span>
          <Link href={CHANNELS} className="text-link hover:underline">{common('list.resetFilters')}</Link>
        </div>}
      </Card>
      {!rows.length ? (
        <Card><EmptyState kind="no-results" text={c('ui.noMatches')} reset={{ href: CHANNELS, label: common('list.resetFilters') }} /></Card>
      ) : (
        <TableFrame className="@container" label={c('listLabel')}>
          <Table aria-label={c('listLabel')} className="block @4xl:table @4xl:table-fixed">
            <THead className="sr-only @4xl:not-sr-only @4xl:table-header-group">
              <tr>
                <Th>{c('columns.name')}</Th>
                <Th className="w-40">{c('columns.state')}</Th>
                <Th className="w-28">{c('columns.month')}</Th>
                <Th className="w-28">{c('columns.cost')}</Th>
                <Th className="w-40">{c('columns.check')}</Th>
                <Th className="w-48">{c('columns.actions')}</Th>
              </tr>
            </THead>
            <tbody className="block @4xl:table-row-group">
              {rows.map(account => {
                const { accountId, name, kind } = account;
                const profile = profiles.get(accountId);
                const Icon = ICONS[kind];
                const tab = KIND_TAB[kind];
                const href = CHANNELS + '?tab=' + tab + (kind === 'pbx' ? '&pbx=' + accountId : kind === 'webchat_site' ? '#widget-' + accountId : '');
                return (
                  <Tr key={accountId} data-channel-account={name} className={rowStyle}>
                    <th scope="row" className="col-span-full min-w-0 text-start align-middle font-normal @4xl:px-3 @4xl:py-3">
                      <div className="flex items-start gap-2">
                        <span className={iconStyle}><Icon aria-hidden className="size-4" /></span>
                        <div className="grid min-w-0 gap-1">
                          {tab ? <Link href={href} className="font-semibold text-link hover:underline">{name}</Link> : <strong>{name}</strong>}
                          <span className="text-caption text-secondary-foreground">{c(`kinds.${kind}`)}</span>
                          {account.isPrimary && <span data-channel-primary=""><StatusLabel tone="blue">{c('primary')}</StatusLabel></span>}
                        </div>
                      </div>
                      {profile && <span data-channel-profile-summary="" className="mt-2 block text-caption text-secondary-foreground">
                        {profileText(profile)}
                        {!profile.aiEnabled && <span className="block">{c('profile.aiOff')}</span>}
                      </span>}
                    </th>
                    <Td className="col-span-full">
                      <StatusLabel className="max-w-full whitespace-normal" tone={account.accountingOnly ? 'teal' : account.status === 'active' ? 'green' : 'gray'}>
                        {c(account.accountingOnly ? 'states.accountingOnly' : `states.${account.status}`)}
                      </StatusLabel>
                      <p className="mt-1 text-caption text-secondary-foreground">
                        {c('ui.last')} {account.lastInboundOn ? d.dateTime(account.lastInboundOn) : c('never')}
                      </p>
                    </Td>
                    <Td className="tabular-nums"><span className={cellTitle}>{c('columns.month')}</span>{c(account.monthUnit, { count: account.monthCount })}</Td>
                    <Td className="tabular-nums"><span className={cellTitle}>{c('columns.cost')}</span>
                      <span data-channel-cost="">{account.costUsd === null ? c('none') : money(Number(account.costUsd))}</span>
                    </Td>
                    <Td className="col-span-full">
                      <span className={cellTitle}>{c('columns.check')}</span>
                      <span data-channel-check="" className={needsReview(account) ? 'font-medium text-label-orange-fg' : 'text-secondary-foreground'}>
                        <CheckCell check={account.check} text={(key, values) => c(`check.${key}`, values)} date={value => d.dateTime(value)} none={c('none')} />
                      </span>
                      {tab && <Link className="mt-1 block text-sm font-medium text-link hover:underline" href={href}>{c('ui.configure')}</Link>}
                    </Td>
                    <Td className="col-span-full">
                      <div className="flex flex-wrap items-center gap-1">
                        {kind !== 'test' && (
                          <form method="get">
                            {hidden}
                            <input type="hidden" name="profile" value={accountId} />
                            <SubmitButton variant="secondary" size="small" aria-label={c('profile.editOf', { name })}>{c('profile.edit')}</SubmitButton>
                          </form>
                        )}
                        <form method="get">
                          {hidden}
                          <input type="hidden" name="rename" value={accountId} />
                          <SubmitButton variant="ghost" size="icon" title={c('rename')} aria-label={c('renameOf', { name })}>
                            <Pencil className="size-4" aria-hidden />
                          </SubmitButton>
                        </form>
                        {account.lastInboundOn === null && account.monthCount === 0 && (
                          <form method="get">
                            {hidden}
                            <input type="hidden" name="remove" value={accountId} />
                            <SubmitButton variant="ghost" size="icon" title={c('remove')} aria-label={c('removeOf', { name })}>
                              <Trash2 className="size-4 text-destructive-on-bg" aria-hidden />
                            </SubmitButton>
                          </form>
                        )}
                        {account.status === 'active' ? (
                          <form method="get">
                            {hidden}
                            <input type="hidden" name="confirm" value={accountId} />
                            <SubmitButton variant="ghost" size="small" aria-label={c('disableOf', { name })}>{c('disable')}</SubmitButton>
                          </form>
                        ) : (
                          <form action={setChannelStatusAction}>
                            {hidden}
                            <input type="hidden" name="accountId" value={accountId} />
                            <input type="hidden" name="status" value="active" />
                            <SubmitButton variant="secondary" size="small" aria-label={c('enableOf', { name })}>{c('enable')}</SubmitButton>
                          </form>
                        )}
                        {!account.isPrimary && kind !== 'test' && (
                          <form action={setPrimaryChannelAction} className="min-w-0">
                            {hidden}
                            <input type="hidden" name="accountId" value={accountId} />
                            <ConfirmSubmit variant="ghost" size="small" className="h-auto min-h-control-small max-w-full whitespace-normal text-link"
                              label={c('makePrimary')} ariaLabel={c('makePrimaryOf', { name })} question={c('makePrimaryQuestion', { name })}
                              confirm={c('makePrimaryConfirm')} cancel={c('cancel')} />
                          </form>
                        )}
                      </div>
                    </Td>
                  </Tr>
                );
              })}
              {groups.total > 0 && !filtered && (
                <Tr className={rowStyle} data-channel-groups-row="">
                  <th scope="row" className="col-span-full text-start align-middle font-semibold @4xl:px-3 @4xl:py-3">
                    <span className="flex items-center gap-2"><span className={iconStyle}><Users aria-hidden className="size-4" /></span>{c('groupsRow.name')}</span>
                  </th>
                  <Td className="col-span-full">{c('groupsRow.state', { linked: groups.linked, total: groups.total })}</Td>
                  <Td><span className={cellTitle}>{c('columns.month')}</span>{c('groupsRow.month', { count: groups.tickets })}</Td>
                  <Td><span className={cellTitle}>{c('columns.cost')}</span>{c('none')}</Td>
                  <Td className="hidden @4xl:table-cell">{c('none')}</Td>
                  <Td className="col-span-full">
                    <Link href={CHANNELS + '?tab=groups'} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                      {c('groupsRow.open')}
                    </Link>
                  </Td>
                </Tr>
              )}
            </tbody>
          </Table>
        </TableFrame>
      )}
    </>
  );
}

/** Столбец "Проверка" (ТЗ 19.14): сохранённый итог проверки бота, число утверждённых шаблонов, запись разговоров. */
function CheckCell({ check, text, date, none }: { check: AccountCheck | null; text: (key: 'telegramOk' | 'telegramPrivacyOff' | 'telegramNever' | 'templates' | 'recordingOn' | 'recordingOff', values?: Record<string, string | number>) => string; date: (value: Date) => string; none: string }) {
  if (!check) return <>{none}</>;
  if (check.kind === 'templates') return <>{text('templates', { count: check.approved })}</>;
  if (check.kind === 'recording') return <>{text(check.on ? 'recordingOn' : 'recordingOff')}</>;
  if (check.privacyOff) return <StatusLabel tone="danger" className="max-w-full whitespace-normal">{text('telegramPrivacyOff')}</StatusLabel>;
  return <>{check.checkedOn ? text('telegramOk', { date: date(check.checkedOn) }) : text('telegramNever')}</>;
}
