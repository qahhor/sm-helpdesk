'use server';

import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { getLocale } from 'next-intl/server';
import { forgetServer, nextRequest, rememberServer, requestLoginLink, safeReturnPath } from '@/modules/hdu/api';
import { BOT_TOKEN_FIELD } from '@/ui/components/BotCheckField';

// Смена способа входа не должна снимать запрос профиля на повторный вход через Smartup.
const loginPath = (locale: string, next: string, formData: FormData, extra = '') =>
  `/${locale}/login?next=${encodeURIComponent(next)}${formData.get('reauth') === '1' ? '&reauth=1' : ''}${extra}`;

export type AddressState = { address: string; error?: 'not_found' | 'rate_limited' };

/** В случае ошибки возвращаем адрес только в форму, без записи в URL и куки. */
export async function rememberServerAction(_previous: AddressState, formData: FormData): Promise<AddressState> {
  const locale = await getLocale();
  const next = safeReturnPath(formData.get('next'), `/${locale}`);
  const address = formData.get('address');
  const result = await rememberServer(address, await nextRequest(), formData.get(BOT_TOKEN_FIELD));
  if (result.found) redirect(loginPath(locale, next, formData));
  return { address: typeof address === 'string' ? address.slice(0, 500) : '', error: result.rateLimited ? 'rate_limited' : 'not_found' };
}

/** Забыть выбранный сервер и ввести другой адрес. */
export async function forgetServerAction(formData: FormData): Promise<void> {
  const locale = await getLocale();
  const next = safeReturnPath(formData.get('next'), `/${locale}`);
  forgetServer(await nextRequest());
  redirect(loginPath(locale, next, formData, '&mode=server'));
}

/**
 * Запрос ссылки для входа (FR-ID-06). Ответ один и тот же для любого адреса:
 * страница показывает одно сообщение, письмо уходит только на подтверждённый адрес клиента.
 */
export async function requestLoginLinkAction(formData: FormData): Promise<void> {
  const locale = await getLocale();
  const next = safeReturnPath(formData.get('next'), `/${locale}`);
  // Письмо уходит после ответа (решение 0501): время ответа одинаковое для любого адреса.
  await requestLoginLink({ email: formData.get('email'), locale, next, botToken: formData.get(BOT_TOKEN_FIELD) }, await nextRequest(), (task) => after(task));
  redirect(loginPath(locale, next, formData, '&mode=link&sent=1'));
}
