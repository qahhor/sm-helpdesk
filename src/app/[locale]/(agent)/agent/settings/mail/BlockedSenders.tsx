import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { AddressLimits } from './AddressLimits';

export async function BlockedSenders({ senders }: { senders: { address: string; createdOn: Date }[] }) {
  const t = await getTranslations('agent.settings.mail');
  const d = await getDates();
  return (
    <AddressLimits kind="blocked" labels={{ ...t.raw('blocked'), cancel: t('queue.cancel'), nothing: t('ui.nothing'), limit: t('ui.limit') }}
      rows={senders.map(row => ({
        address: row.address, since: t('blocked.since', { time: d.date(row.createdOn) }),
        question: t('blocked.question', { address: row.address }),
      }))} />
  );
}
