'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { markRead, unreadCount } from '@/modules/hdn/api/notifications';
import { requireClientActor } from '@/modules/hdu/api';

/** Счётчик колокольчика после перехода между страницами (решение 5 вехи M4). */
export async function clientUnreadAction(): Promise<number> {
  const client = await requireClientActor();
  return unreadCount(client.actor);
}

// Отбор "Непрочитанные" после "Прочитать все" остаётся (U2-6, решение 0389): страница скажет "Непрочитанных нет".
export async function markAllClientAction(formData?: FormData): Promise<void> {
  const client = await requireClientActor();
  await markRead(client.actor, 'all');
  const show = formData?.get('show') === 'unread' ? '?show=unread' : '';
  redirect(`/${await getLocale()}/notifications${show}`);
}
