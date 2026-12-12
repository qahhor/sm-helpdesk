import { getEnv } from '@/env';
import { LOCALES } from '@/i18n/locales';
import { discoveryResponse, publicDiscoveryPages, publicSiteCodes, publicSiteSitemapPath, sitemapIndex, sitemapParts } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [pages, sites] = await Promise.all([publicDiscoveryPages(), publicSiteCodes()]);
  // Карты отдельных справок (EXT1-4d, решение 0347) входят в общий индекс: поисковик находит их по одному адресу.
  const paths = [...LOCALES.flatMap(locale => sitemapParts(locale, pages.filter(page => page.locale === locale).length)), ...sites.map(publicSiteSitemapPath)];
  return discoveryResponse(sitemapIndex(getEnv().HUB_URL, paths), 'application/xml');
}
