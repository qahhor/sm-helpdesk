import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { publicFeedResponse } from '@/modules/hdk/api/public';
import { EDGE_CACHE_HEADER, EDGE_CACHE_PUBLIC } from '@/security/csp';

// Лента RSS открытой справки /{язык}/kb/feed.xml (веха K3, задача Г2; KB-30, K-I10): свежие публичные статьи языка
// адреса. Сессию не читает и кук не ставит: адрес с окончанием .xml прокси не проходит вовсе (src/proxy.ts, matcher).
// Тексты канала из messages/*.json; записи и XML строит publicFeedResponse. Неверный язык: 404.
export const dynamic = 'force-dynamic';

export async function GET(request: Request, ctx: RouteContext<'/[locale]/kb/feed.xml'>): Promise<Response> {
  const { locale } = await ctx.params;
  if (!isLocale(locale)) return publicFeedResponse({ locale }, { title: '', description: '' });
  const t = await getTranslations({ locale, namespace: 'kbReader.feed' });
  const response = await publicFeedResponse({ locale }, { title: t('title'), description: t('description') });
  // Кеш Cloudflare 5 минут только адресу ленты без строки запроса: его снимает сброс по адресу (решение 0239, находка
  // B-I1). Адрес со строкой запроса лёг бы в кеш под своим ключом, и сброс его бы не нашёл.
  if (response.status === 200) response.headers.set(EDGE_CACHE_HEADER, new URL(request.url).search === '' ? EDGE_CACHE_PUBLIC : 'no-store');
  return response;
}
