'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { markRead } from '@/modules/hdn/api/notifications';
import { requireStaffActor } from '@/modules/hdu/api';

// Отбор "Непрочитанные" после "Прочитать все" остаётся (U2-6, решение 0389): страница скажет "Непрочитанных нет".
export async function markAllStaffAction(formData?: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await markRead(staff.actor, 'all');
  const show = formData?.get('show') === 'unread' ? '?show=unread' : '';
  redirect(`/${await getLocale()}/agent/notifications${show}`);
}
