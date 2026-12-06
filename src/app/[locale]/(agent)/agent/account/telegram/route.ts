import { type NextRequest, NextResponse } from 'next/server';
import { getEnv } from '@/env';
import { isLocale } from '@/i18n/locales';
import { isOwnNavigation } from '@/modules/hdc/api';
import { startStaffTelegramLinkOfRequest } from '@/modules/hdu/api/forward';

// Кнопка "Привязать Telegram" в учётной записи сотрудника (веха C1, CH-29; план C1, решение 12): код привязки и
// переход в бота. Обычная ссылка, как у клиента: форма не может уйти на чужой адрес (CSP form-action 'self').
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: RouteContext<'/[locale]/agent/account/telegram'>): Promise<Response> {
  const { locale } = await params;
  if (!isLocale(locale)) return new NextResponse(null, { status: 404 });
  const back = (query: string) => new URL(`/${locale}${query}`, getEnv().HUB_URL).toString();
  // Код создаётся только по переходу самого сотрудника: чужой сайт и предзагрузка ссылок попадают на страницу учётной записи.
  if (!isOwnNavigation(request.headers)) {
    const refused = NextResponse.redirect(back('/agent/account'), 303);
    refused.headers.set('Cache-Control', 'no-store');
    return refused;
  }
  const result = await startStaffTelegramLinkOfRequest({ headers: request.headers });
  const target =
    'url' in result ? result.url : result.error === 'no_session' ? back(`/staff/login?next=%2F${locale}%2Fagent%2Faccount`) : back(`/agent/account?telegram=${result.error}`);
  const response = NextResponse.redirect(target, 303);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
