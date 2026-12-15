import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isLocale } from '@/i18n/locales';
import { openNotification, type PersonActor } from '@/modules/hdn/api/notifications';
import { type NoticeAudience, notificationHref } from './notification-href';

// Открыть уведомление по ссылке из списка (план HDN1, часть В): отметка прочтения и переход по общей карте видов.
// Отметку ставит только переход со своей страницы или набранный адрес (Sec-Fetch-Site same-origin или none): ссылка
// с чужого сайта ведёт в список и ничего не меняет. Чужое или несуществующее уведомление тоже ведёт в список.

export async function openNoticeAndGo(actor: PersonActor, audience: NoticeAudience, localeRaw: string, id: string): Promise<never> {
  const locale = isLocale(localeRaw) ? localeRaw : 'ru';
  const list = audience === 'client' ? '/notifications' : '/agent/notifications';
  const site = (await headers()).get('sec-fetch-site');
  const own = site === null || site === 'same-origin' || site === 'none';
  const row = own ? await openNotification(actor, id) : null;
  redirect(`/${locale}${row ? notificationHref(row, audience) : list}`);
}
