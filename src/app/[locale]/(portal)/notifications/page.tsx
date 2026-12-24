import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { firstParam } from '@/lib/search-params';
import { listNotifications } from '@/modules/hdn/api/notifications';
import { requireClientActor } from '@/modules/hdu/api';
import { NotificationsList } from '@/ui/components/NotificationsList';
import { Segmented } from '@/ui/components/Segmented';
import { isUnreadView, moreHrefOf, notificationFilter, notificationItems, notificationLabelsFor } from '../../notifications-view';
import { markAllClientAction } from './actions';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('common.notifications.title');

// Уведомления клиента (FR-NT-03): что произошло по его обращениям и обращениям, на которые он подписан.
export default async function ClientNotificationsPage({ searchParams }: PageProps<'/[locale]/notifications'>) {
  const find = listQuery(await searchParams);
  const client = await requireClientActor();
  const t = await getTranslations('common.notifications');
  const params = await searchParams;
  const before = firstParam(params.before);
  const unread = isUnreadView(firstParam(params.show));
  const rows = await listNotifications(client.actor, { ...(before ? { before } : {}), unread, q: find });
  const filter = await notificationFilter('/notifications', unread);
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
        <SearchField q={find} name="find" />
      <Segmented label={filter.label} items={filter.items} className="self-start" />
      <NotificationsList
        items={await notificationItems(rows, await getClientDates(), '/notifications')}
        labels={await notificationLabelsFor(unread)}
        markAll={markAllClientAction}
        moreHref={moreHrefOf('notifications', rows, 50, unread, find)}
        unread={unread}
      />
    </>
  );
}
