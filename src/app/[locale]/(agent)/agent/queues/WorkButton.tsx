import { getTranslations } from 'next-intl/server';
import { WorkSwitcher } from './WorkSwitcher';

export async function WorkButton({ user, current }: { user: string; current?: number }) {
  const t = await getTranslations('agent');
  return <WorkSwitcher user={user} current={current} labels={{
    title: t('zc2.title'), open: t('zc2.open'), drafts: t('zc2.drafts'), remove: t('zc2.remove'),
    fresh: t('zc2.fresh'), draft: t('zc2.draft'), empty: t('zc2.empty'), more: t('zc2.more'),
    failed: t('zc2.failed'), loading: t('ticket.history.loading'), close: t('queues.preview.close'),
  }} />;
}
