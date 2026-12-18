import { getTranslations } from 'next-intl/server';
import { AVAILABILITY_STATUSES } from '@/modules/hdt/api/availability';
import type { StaffContext } from '@/modules/hdu/api';
import { ChatInbox } from './ChatInbox';
import type { ChatLocation } from './inbox';
import { loadInbox } from './load';

export async function ChatPanel({ staff, location, current }: { staff: StaffContext; location: ChatLocation; current?: number }) {
  const [initial, t] = await Promise.all([loadInbox(staff), getTranslations('agent.chats')]);
  if (!initial) return null;
  return (
    <ChatInbox initial={initial} current={current} location={location} labels={{
      title: t('title'), caption: t('caption'), emptyTitle: t('emptyTitle'), wait: t('columns.wait'),
      views: { label: t('views.label'), all: t('views.all'), waiting: t('views.waiting'), mine: t('inbox.mine'), ai: t('views.ai') },
      states: { waiting: t('states.waiting'), mine: t('states.mine'), ai: t('states.ai') },
      empty: { all: t('empty.all'), waiting: t('empty.waiting'), mine: t('empty.mine'), ai: t('empty.ai') },
      status: {
        label: t('status.label'), apply: t('status.apply'), saving: t('status.saving'), saved: t('status.saved'), failed: t('inbox.failed'),
        options: AVAILABILITY_STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) })),
      },
      timer: { soon: t('timer.soon'), breached: t('timer.breached') },
      search: t('inbox.search'), clear: t('inbox.clear'), sort: t('inbox.sort'), waiting: t('inbox.waiting'), recent: t('inbox.recent'),
      back: t('inbox.back'), skip: t('inbox.skip'), outside: t('inbox.outside'), notFound: t('inbox.notFound'),
      stale: t('inbox.stale'), retry: t('inbox.retry'), staff: t('inbox.staff'), system: t('inbox.system'), reply: t('inbox.reply'),
      unassigned: t('inbox.unassigned'), last: t('inbox.last'), capacity: t.raw('inbox.capacity') as string,
    }} />
  );
}
