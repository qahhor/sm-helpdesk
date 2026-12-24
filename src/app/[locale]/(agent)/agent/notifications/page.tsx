import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { firstParam } from '@/lib/search-params';
import { listNotifications } from '@/modules/hdn/api/notifications';
import { requireStaffActor } from '@/modules/hdu/api';
import { NotificationsList } from '@/ui/components/NotificationsList';
import { Segmented } from '@/ui/components/Segmented';
import { PageHeader } from '@/ui/components/PageHeader';
import { isUnreadView, moreHrefOf, notificationFilter, notificationItems, notificationLabelsFor } from '../../../notifications-view';
import { markAllStaffAction } from './actions';

export const generateMetadata = localizedTitle('common.notifications.title');

// Уведомления сотрудника (FR-NT-03): упоминания, ответы клиентов, нарушения сроков, вернувшиеся отложенные.
export default async function StaffNotificationsPage({ searchParams }: PageProps<'/[locale]/agent/notifications'>) {
  const find = listQuery(await searchParams);
  const staff = await requireStaffActor();
  const t = await getTranslations();
  const params = await searchParams;
  const before = firstParam(params.before);
  const unread = isUnreadView(firstParam(params.show));
  const rows = await listNotifications(staff.actor, { ...(before ? { before } : {}), unread, q: find });
  const filter = await notificationFilter('/agent/notifications', unread);
  return (
    <>
      <PageHeader
        title={t('common.notifications.title')}
        breadcrumbs={[{ label: t('agent.home.title'), href: '/agent' }, { label: t('common.notifications.title') }]}
        breadcrumbsLabel={t('agent.breadcrumbs')}
      />
        <SearchField q={find} name="find" />
      <Segmented label={filter.label} items={filter.items} className="self-start" />
      <NotificationsList
        items={await notificationItems(rows, await getDates(), '/agent/notifications')}
        labels={await notificationLabelsFor(unread)}
        markAll={markAllStaffAction}
        moreHref={moreHrefOf('notifications', rows, 50, unread, find)}
        unread={unread}
      />
    </>
  );
}
