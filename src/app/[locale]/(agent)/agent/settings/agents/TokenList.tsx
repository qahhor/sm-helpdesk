import { ChevronRight } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { AgentTokenView } from '@/modules/hda/api/agent-admin';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { wholeListFooter } from '@/ui/components/list-footer';
import { href, type Selection } from './directory';
import { FilterLink as Link } from '@/ui/components/FilterLink';

export const STATE_TONES = { active: 'green', expired: 'orange', revoked: 'gray' } as const;

export async function TokenList({ tokens, selection, filtered }: { tokens: AgentTokenView[]; selection: Selection; filtered: boolean }) {
  const t = await getTranslations('agent.settings.agents');
  const d = await getDates();
  if (!tokens.length) return (
    <Card><EmptyState title={t(filtered ? 'ui.noResults' : 'emptyTitle')} text={t(filtered ? 'ui.noResultsText' : 'emptyText')} /></Card>
  );
  return (
    <TableFrame label={t('listLabel')} footer={await wholeListFooter(tokens.length)} className="@container">
      <Table aria-label={t('listLabel')} className="block @3xl:table">
        <THead className="sr-only @3xl:not-sr-only @3xl:table-header-group">
          <tr>
            {['columns.name', 'ui.access', 'columns.tools', 'columns.calls', 'ui.action'].map(key =>
              <Th key={key} className="whitespace-normal">{t(key)}</Th>)}
          </tr>
        </THead>
        <tbody className="block @3xl:table-row-group">
          {tokens.map(token => {
            const detail = href(selection, token.tokenId);
            return (
              <Tr key={token.tokenId} data-agent-token-row={token.name} className="grid grid-cols-1 gap-3 p-4 @md:grid-cols-2 @3xl:table-row [&>td]:h-auto">
                <th scope="row" className="min-w-0 text-start font-normal wrap-anywhere @3xl:w-1/4 @3xl:p-3">
                  <Link href={detail} className="font-semibold text-link hover:underline">{token.name}</Link>
                  <span className="mt-1 block text-xs text-secondary-foreground">{t('last4', { last4: token.last4 })}</span>
                </th>
                <Td className="p-0 @3xl:p-3">
                  <StatusLabel tone={STATE_TONES[token.state]}>{t('states.' + token.state)}</StatusLabel>
                  <span className="mt-1 block text-xs text-secondary-foreground">
                    {token.revokedAt ? t('ui.revokedOn', { date: d.date(token.revokedAt) }) : t('ui.until', { date: d.date(token.expiresAt) })}
                  </span>
                </Td>
                <Td className="p-0 @3xl:p-3">
                  <div className="flex flex-wrap gap-1">
                    <StatusLabel tone={token.state !== 'active' ? 'gray' : token.writeTools ? 'purple' : 'blue'}>
                      {t(token.writeTools ? 'ui.writes' : 'ui.readOnly')}
                    </StatusLabel>
                    {token.isEventParent && <StatusLabel tone="teal">{t('eventParent.mark')}</StatusLabel>}
                  </div>
                  <span className="mt-1 block text-xs text-secondary-foreground">{t('toolCounts', { read: token.readTools, write: token.writeTools })}</span>
                </Td>
                <Td className="p-0 tabular-nums @3xl:p-3">
                  <span className="block text-xs text-secondary-foreground @3xl:hidden">{t('columns.calls')}</span>
                  <span className="font-semibold">{t('callsOf', { calls: token.callsToday, limit: token.dailyLimit })}</span>
                  {token.state === 'active' && token.callsToday >= token.dailyLimit && <span className="ms-1 text-xs font-semibold text-label-orange-fg">{t('ui.full')}</span>}
                  <span className="mt-1 block text-xs text-secondary-foreground">
                    {token.lastUsedAt ? t('ui.last', { date: d.calendar(token.lastUsedAt) }) : t('never')}
                  </span>
                </Td>
                <Td className="p-0 @3xl:p-3">
                  <Link href={detail} className="inline-flex min-h-control items-center gap-1 font-medium text-link hover:underline">
                    {t(token.state === 'revoked' ? 'ui.inspect' : 'ui.manage')}<span className="sr-only"> {token.name}</span>
                    <ChevronRight className="size-4" aria-hidden />
                  </Link>
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </TableFrame>
  );
}
