import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import type { AgentTokenView } from '@/modules/hda/api/agent-admin';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';

// Список токенов AI-сотрудников (экран 8.12): имя, инструменты чтения и записи, срок, последний вызов, вызовы за
// сутки из предела, состояние. Значения токена здесь нет: только последние 4 знака.

export const STATE_TONES = { active: 'green', expired: 'gray', revoked: 'danger' } as const;

export async function TokenList({ tokens }: { tokens: AgentTokenView[] }) {
  const t = await getTranslations('agent.settings.agents');
  const d = await getDates();
  if (tokens.length === 0)
    return (
      <Card>
        <EmptyState title={t('emptyTitle')} text={t('emptyText')} />
      </Card>
    );
  return (
    <TableFrame label={t('listLabel')}>
      <Table aria-label={t('listLabel')}>
        <THead>
          <tr>
            {(['name', 'tools', 'expiresAt', 'lastUsedAt', 'calls', 'state'] as const).map((column) => (
              <Th key={column}>
                {t(`columns.${column}`)}
              </Th>
            ))}
          </tr>
        </THead>
        <tbody>
          {tokens.map((token) => (
            <Tr key={token.tokenId} data-agent-token-row={token.name}>
              <th scope="row" className="h-row px-3 py-2 text-start align-middle font-normal">
                <Link href={`/agent/settings/agents/${token.tokenId}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
                  {token.name}
                </Link>
                <span className="block text-muted-foreground">{t('last4', { last4: token.last4 })}</span>
                {token.isEventParent && <span className="block text-muted-foreground">{t('eventParent.mark')}</span>}
              </th>
              <Td>{t('toolCounts', { read: token.readTools, write: token.writeTools })}</Td>
              <td className="whitespace-nowrap px-3 py-3">{d.date(token.expiresAt)}</td>
              <td className="whitespace-nowrap px-3 py-3">{token.lastUsedAt ? d.calendar(token.lastUsedAt) : t('never')}</td>
              <td className="whitespace-nowrap px-3 py-3 tabular-nums">{t('callsOf', { calls: token.callsToday, limit: token.dailyLimit })}</td>
              <Td>
                <StatusLabel tone={STATE_TONES[token.state]}>{t(`states.${token.state}`)}</StatusLabel>
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </TableFrame>
  );
}
