import { type NextRequest, NextResponse } from 'next/server';
import { getEnv } from '@/env';
import { isLocale } from '@/i18n/locales';
import { formatTicketRef } from '@/lib/ticket-ref';
import { isOwnNavigation } from '@/modules/hdc/api';
import { continueLink } from '@/modules/hdh/api/continue';
import { parseNumber } from '@/modules/hdt/api';
import { requireClientActor } from '@/modules/hdu/api';

// "Продолжить в Telegram" и "Продолжить в WhatsApp" на странице обращения (CR-12, решение 0526): переход в бот или на
// номер поддержки с номером обращения. Обычная ссылка, как "Привязать Telegram": форма не может уйти на чужой адрес
// (form-action 'self'). Код привязки создаётся только по переходу самого человека: чужой сайт и предзагрузка ссылок
// попадают на страницу обращения, код и попытки не тратятся.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: RouteContext<'/[locale]/tickets/[number]/continue'>): Promise<Response> {
  const { locale, number: rawNumber } = await params;
  const number = parseNumber(decodeURIComponent(rawNumber));
  if (!isLocale(locale) || number === null) return new NextResponse(null, { status: 404 });
  const page = (query: string) => new URL(`/${locale}/tickets/${formatTicketRef(number)}${query}`, getEnv().HUB_URL).toString();
  const done = (target: string) => {
    const response = NextResponse.redirect(target, 303);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  };
  if (!isOwnNavigation(request.headers)) return done(page(''));
  const client = await requireClientActor();
  const result = await continueLink(client, { number, via: request.nextUrl.searchParams.get('via') ?? '' });
  return done('url' in result ? result.url : page(`?continue=${result.error}#continue`));
}
