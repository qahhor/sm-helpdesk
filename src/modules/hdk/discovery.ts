import { NOINDEX_HEADER, publicIndexingOf } from '@/security/indexing';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { DiscoveryPage } from './core/discovery';
import { xmlText } from './feed';
import { absoluteUrl, publicHomePath, publicReleasesPath } from './urls';

export const sitemapPath = (locale: Locale) => '/sitemap-' + locale + '.xml';

export function sitemapParts(locale: Locale, entries: number) {
  const count = Math.max(1, Math.ceil(entries / SITEMAP_SIZE));
  return count === 1 ? [sitemapPath(locale)] : Array.from({ length: count }, (_, ix) => sitemapPath(locale) + '?part=' + (ix + 1));
}

export function indexHomes(): DiscoveryPage[] {
  return LOCALES.flatMap(locale => [
    { key: 'help', locale, path: publicHomePath(locale), title: 'Smartup' },
    { key: 'releases', locale, path: publicReleasesPath(locale), title: 'Smartup' },
  ]);
}

export function languageLinks(base: string, pages: DiscoveryPage[]) {
  return Object.fromEntries(pages.map(page => [page.locale, absoluteUrl(base, page.path)]));
}

export function discoveryResponse(body: string, mime: string) {
  // Стенд без индексации (план KB1, решение 9): карты сайта, llms.txt и RSS тоже с X-Robots-Tag, прокси их не проходит.
  const headers: Record<string, string> = { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store', 'Cloudflare-CDN-Cache-Control': 'no-store' };
  if (!publicIndexingOf(process.env)) headers[NOINDEX_HEADER.key] = NOINDEX_HEADER.value;
  return new Response(body, { headers });
}

export function sitemapIndex(base: string, paths: string[]) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    paths.map(path => '<sitemap><loc>' + xmlText(absoluteUrl(base, path)) + '</loc></sitemap>').join('\n') + '</sitemapindex>';
}

export function languageSitemap(base: string, pages: DiscoveryPage[], locale: Locale, offset = 0) {
  const groups = new Map<string, DiscoveryPage[]>();
  for (const page of pages) {
    const group = groups.get(page.key);
    if (group) group.push(page);
    else groups.set(page.key, [page]);
  }
  const entries = pages.filter(page => page.locale === locale).slice(offset, offset + SITEMAP_SIZE).map(page => {
    const alternates = groups.get(page.key)!.map(other => '<xhtml:link rel="alternate" hreflang="' + other.locale +
      '" href="' + xmlText(absoluteUrl(base, other.path)) + '"/>').join('');
    return '<url><loc>' + xmlText(absoluteUrl(base, page.path)) + '</loc>' +
      (page.modified ? '<lastmod>' + page.modified.toISOString() + '</lastmod>' : '') + alternates + '</url>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' + entries.join('\n') + '</urlset>';
}

// Keep ample room for three alternate URLs per entry under the sitemap byte limit.
export const SITEMAP_SIZE = 5000;
