import { getEnv } from '@/env';
import { LOCALES } from '@/i18n/locales';
import { discoveryResponse, publicDiscoveryPages, publicHost, publicSiteCodes, publicSiteSitemap, publicSiteSitemapPath, sitemapIndex, sitemapParts } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

export async function GET() {
  const host = await publicHost();
  if (host.unknown) return new Response(null, { status: 404 });
  // На домене базы карта одна, её страницы на всех языках.
  if (host.site) return discoveryResponse((await publicSiteSitemap(host.site.code)) ?? '', 'application/xml');
  const [pages, sites] = await Promise.all([publicDiscoveryPages(), publicSiteCodes()]);
  // Карты отдельных справок (EXT1-4d, решение 0347) входят в общий индекс: поисковик находит их по одному адресу.
  const paths = [...LOCALES.flatMap(locale => sitemapParts(locale, pages.filter(page => page.locale === locale).length)), ...sites.map(publicSiteSitemapPath)];
  return discoveryResponse(sitemapIndex(getEnv().HUB_URL, paths), 'application/xml');
}
