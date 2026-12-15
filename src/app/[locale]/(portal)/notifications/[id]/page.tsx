import { requireClientActor } from '@/modules/hdu/api';
import { openNoticeAndGo } from '../../../notification-open';

// Переход из списка уведомлений клиента (план HDN1, часть В): отметка прочтения и переход, своей страницы нет.
export const dynamic = 'force-dynamic';

export default async function OpenClientNotificationPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const client = await requireClientActor();
  const { locale, id } = await params;
  return openNoticeAndGo(client.actor, 'client', locale, id);
}
