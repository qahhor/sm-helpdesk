import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { SuppressionRow } from '@/modules/hdn/api/mail-settings';
import { AddressLimits } from './AddressLimits';

export async function Suppressions({ rows }: { rows: SuppressionRow[] }) {
  const t = await getTranslations('agent.settings.mail');
  const d = await getDates();
  return (
    <AddressLimits kind="suppressed" labels={{ ...t.raw('suppressed'), cancel: t('queue.cancel'), nothing: t('ui.nothing'), limit: t('ui.limit') }}
      rows={rows.map(row => ({
        address: row.address, since: t('suppressed.since', { time: d.date(row.createdOn) }),
        question: t('suppressed.question', { address: row.address }),
        reason: t(`suppressed.reasons.${row.reason}`), detail: row.detail,
      }))} />
  );
}
