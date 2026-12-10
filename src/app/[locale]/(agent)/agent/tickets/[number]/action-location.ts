import 'server-only';
import { refresh } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { env } from '@/env';
import { queueActionHref } from '@/modules/hdt/api';
import { sameTicketPage, TICKET_NOTICE_COOKIE } from './notice-cookie';

export async function ticketRequestPath(): Promise<string> {
  return (await headers()).get('x-hub-path') ?? '';
}

/**
 * Итог действия страницы обращения (план UX8, решение П4). Действие на той же странице не переходит по адресу:
 * итог (done, error, ch) уходит в короткую cookie этой страницы, страница перечитывается без перехода. Переход
 * по адресу пересоздавал границы загрузки страницы и терял фокус, превью и сообщения (решения 0319 и 0320).
 * Действие, которое ведёт на другую страницу (решение, проблема, следующее обращение, очередь), перенаправляет,
 * как раньше, с сохранением очереди, из которой открыто обращение.
 */
export async function redirectAfterTicketAction(target: string): Promise<void> {
  const source = await ticketRequestPath();
  const href = queueActionHref(target, source);
  const [path = '', query = ''] = href.split('?', 2);
  const [sourcePath = ''] = source.split('?', 1);
  if (!sameTicketPage(path, sourcePath)) redirect(href);
  const params = new URLSearchParams(query);
  const notice = new URLSearchParams();
  for (const key of ['done', 'error', 'ch'] as const) {
    const value = params.get(key);
    if (value) notice.set(key, value);
  }
  // Отметка показа: два одинаковых итога подряд (например, два "статус изменён") показываются оба, с фокусом.
  notice.set('id', `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
  (await cookies()).set(TICKET_NOTICE_COOKIE, notice.toString(), {
    path: sourcePath,
    maxAge: 60,
    sameSite: 'lax',
    secure: env.HUB_URL.startsWith('https:'),
    // Не httpOnly: показанный итог снимает браузер (NoticeCookieClear), в cookie только коды итога.
    httpOnly: false,
  });
  refresh();
}
