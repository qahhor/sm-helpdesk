import 'server-only';
import { refresh } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { env } from '@/env';
import { queueActionHref } from '@/modules/hdt/api';
import { noticeCookieValue, sameTicketPage, type TicketActionNotice, TICKET_NOTICE_COOKIE } from './notice-cookie';

export async function ticketRequestPath(): Promise<string> {
  return (await headers()).get('x-hub-path') ?? '';
}

export type { TicketActionNotice } from './notice-cookie';

/**
 * Итог действия страницы обращения без записи (план IMP2, решение 4). Действие, которое ведёт на другую страницу,
 * перенаправляет; на той же странице возвращает коды итога и отметку показа. Записывает их в cookie и перечитывает
 * страницу вызывающий: redirectAfterTicketAction на сервере или кнопка в браузере (TicketActionForm).
 */
export async function ticketActionNotice(target: string): Promise<TicketActionNotice> {
  const source = await ticketRequestPath();
  const href = queueActionHref(target, source);
  const [path = '', query = ''] = href.split('?', 2);
  const [sourcePath = ''] = source.split('?', 1);
  if (!sameTicketPage(path, sourcePath)) redirect(href);
  const params = new URLSearchParams(query);
  // Отметка показа: два одинаковых итога подряд (например, два "статус изменён") показываются оба, с фокусом.
  const notice: TicketActionNotice = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` };
  for (const key of ['done', 'error', 'ch'] as const) {
    const value = params.get(key);
    if (value) notice[key] = value;
  }
  return notice;
}

/**
 * Итог действия страницы обращения (план UX8, решение П4). Действие на той же странице не переходит по адресу:
 * итог (done, error, ch) уходит в короткую cookie этой страницы, страница перечитывается без перехода. Переход
 * по адресу пересоздавал границы загрузки страницы и терял фокус, превью и сообщения (решения 0319 и 0320).
 * Действие, которое ведёт на другую страницу (решение, проблема, следующее обращение, очередь), перенаправляет,
 * как раньше, с сохранением очереди, из которой открыто обращение.
 */
export async function redirectAfterTicketAction(target: string): Promise<void> {
  const notice = await ticketActionNotice(target);
  const [sourcePath = ''] = (await ticketRequestPath()).split('?', 1);
  (await cookies()).set(TICKET_NOTICE_COOKIE, noticeCookieValue(notice), {
    path: sourcePath,
    maxAge: 60,
    sameSite: 'lax',
    secure: env.HUB_URL.startsWith('https:'),
    // Не httpOnly: показанный итог снимает браузер (NoticeCookieClear), в cookie только коды итога.
    httpOnly: false,
  });
  refresh();
}
