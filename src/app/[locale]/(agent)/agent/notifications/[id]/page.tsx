import { requireStaffActor } from '@/modules/hdu/api';
import { openNoticeAndGo } from '../../../../notification-open';

// Переход из списка уведомлений сотрудника (план HDN1, часть В): отметка прочтения и переход, своей страницы нет.
export const dynamic = 'force-dynamic';

export default async function OpenStaffNotificationPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const staff = await requireStaffActor();
  const { locale, id } = await params;
  return openNoticeAndGo(staff.actor, 'staff', locale, id);
}
