import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { publicReleaseFeed } from '@/modules/hdk/api/public';
import { EDGE_CACHE_HEADER, EDGE_CACHE_PUBLIC, edgeCacheOverride } from '@/security/csp';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, ctx: RouteContext<'/[locale]/releases/feed.xml'>) {
  const { locale } = await ctx.params;
  if (!isLocale(locale)) return new Response(null, { status: 404 });
  const t = await getTranslations({ locale, namespace: 'releaseReader' });
  const response = await publicReleaseFeed({ locale }, { title: t('title'), description: t('feed') });
  const url = new URL(request.url);
  response.headers.set(EDGE_CACHE_HEADER, edgeCacheOverride(url.pathname, url.search, request.headers) ?? EDGE_CACHE_PUBLIC);
  return response;
}
