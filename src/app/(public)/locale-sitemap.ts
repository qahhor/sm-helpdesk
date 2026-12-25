import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { discoveryResponse, languageSitemap, publicDiscoveryPages, publicHost, SITEMAP_SIZE, sitemapIndex, sitemapParts } from '@/modules/hdk/api/public';

export async function localeSitemap(request: Request, locale: Locale) {
  // Карты по языкам только у портала: на домене базы одна /sitemap.xml.
  if ((await publicHost()).address || (await publicHost()).unknown) return new Response(null, { status: 404 });
  const base = getEnv().HUB_URL;
  const pages = await publicDiscoveryPages();
  const paths = sitemapParts(locale, pages.filter(item => item.locale === locale).length);
  const value = new URL(request.url).searchParams.get('part');
  const part = Number(value ?? 1);
  if (value !== null && (!/^[1-9]\d*$/.test(value) || part > paths.length)) return new Response(null, { status: 404 });
  if (paths.length > 1 && value === null) {
    return discoveryResponse(sitemapIndex(base, paths), 'application/xml');
  }
  return discoveryResponse(languageSitemap(base, pages, locale, (part - 1) * SITEMAP_SIZE), 'application/xml');
}
