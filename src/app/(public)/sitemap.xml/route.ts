import { getEnv } from '@/env';
import { LOCALES } from '@/i18n/locales';
import { discoveryResponse, publicDiscoveryPages, sitemapIndex, sitemapParts } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

export async function GET() {
  const pages = await publicDiscoveryPages();
  const paths = LOCALES.flatMap(locale => sitemapParts(locale, pages.filter(page => page.locale === locale).length));
  return discoveryResponse(sitemapIndex(getEnv().HUB_URL, paths), 'application/xml');
}
