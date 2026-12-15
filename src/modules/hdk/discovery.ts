import { EDGE_CACHE_HEADER, EDGE_CACHE_PUBLIC } from '@/security/csp';
import { NOINDEX_HEADER, publicIndexingOf } from '@/security/indexing';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { DiscoveryPage } from './core/discovery';
import { xmlText } from './feed';
import { absoluteUrl, publicHomePath, publicLlmsFullPath, publicReleasesPath } from './urls';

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

/** Язык x-default: копия для посетителя, чей язык не ru, uz и en (план IMP2, решение 13; находка P3-21). */
export const X_DEFAULT_LOCALE: Locale = 'ru';

/** Языковые версии страницы для alternates.languages; x-default на русскую копию, если она есть. */
export function languageLinks(base: string, pages: DiscoveryPage[]) {
  const links: Record<string, string> = Object.fromEntries(pages.map(page => [page.locale, absoluteUrl(base, page.path)]));
  if (links[X_DEFAULT_LOCALE]) links['x-default'] = links[X_DEFAULT_LOCALE];
  return links;
}

/**
 * Ответ карты сайта, llms.txt и RSS. edgeCache (план IMP2, решение 9): llms.txt и llms-full.txt лежат в кеше Cloudflare
 * на тот же срок, что страницы справки (EDGE_CACHE_PUBLIC), браузер их не хранит; в них только открытые статьи,
 * одинаковые для всех. Карты сайта и ленты как раньше без кеша.
 */
export function discoveryResponse(body: string, mime: string, options: { edgeCache?: boolean } = {}) {
  // Стенд без индексации (план KB1, решение 9): карты сайта, llms.txt и RSS тоже с X-Robots-Tag, прокси их не проходит.
  const headers: Record<string, string> = options.edgeCache
    ? { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store', [EDGE_CACHE_HEADER]: EDGE_CACHE_PUBLIC }
    : { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store', [EDGE_CACHE_HEADER]: 'no-store' };
  if (!publicIndexingOf(process.env)) headers[NOINDEX_HEADER.key] = NOINDEX_HEADER.value;
  return new Response(body, { headers });
}

/** Строка-указатель llms.txt на полный текст справки. */
const LLMS_FULL_NOTE = 'Full text of every public article in Markdown: ';

/** Открытая статья для llms.txt: адрес страницы (ссылка ведёт на её копию .md), заголовок и "Коротко". */
export type LlmsArticle = { locale: Locale; path: string; title: string; summary: string };

/** Текст ссылки Markdown одной строкой: переносы в пробел, скобки и обратная черта экранируются. */
const llmsText = (value: string) => value.replace(/\s+/g, ' ').trim().replace(/[\\[\]<>]/g, '\\$&');

/**
 * llms.txt (план IMP2, решение 9; находка P2-11 оценки 11.12.2026): по языкам главная справки, разделы и строка на
 * каждую открытую статью "- [Заголовок](адрес .md): Коротко". Markdown статьи отдаёт маршрут {адрес}.md.
 */
export function llmsIndex(base: string, input: { sections: DiscoveryPage[]; articles: LlmsArticle[] }, site?: { title: string; homePath: (locale: Locale) => string }) {
  // Отдельная справка (EXT1-4d, решение 0347): своё название и главная, без указателя на llms-full.txt общей справки.
  const title = site ? llmsText(site.title) : 'Smartup Help';
  const lines = site ? ['# ' + title] : ['# Smartup Help', '', '> ' + LLMS_FULL_NOTE + absoluteUrl(base, publicLlmsFullPath())];
  for (const locale of LOCALES) {
    lines.push('', '## ' + locale.toUpperCase(), '', '- [' + title + ' (' + locale + ')](' + absoluteUrl(base, (site?.homePath ?? publicHomePath)(locale)) + ')');
    for (const section of input.sections.filter(section => section.locale === locale))
      lines.push('- [' + llmsText(section.title) + '](' + absoluteUrl(base, section.path) + ')');
    for (const article of input.articles.filter(article => article.locale === locale)) {
      const summary = article.summary.replace(/\s+/g, ' ').trim();
      lines.push('- [' + llmsText(article.title) + '](' + absoluteUrl(base, article.path + '.md') + ')' + (summary ? ': ' + summary : ''));
    }
  }
  return lines.join('\n') + '\n';
}

/** llms-full.txt: тексты открытых статей подряд, как их отдаёт маршрут .md, через разделитель Markdown. */
export function llmsFull(articles: string[]) {
  return ['# Smartup Help', ...articles].join('\n\n---\n\n') + '\n';
}

export function sitemapIndex(base: string, paths: string[]) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    paths.map(path => '<sitemap><loc>' + xmlText(absoluteUrl(base, path)) + '</loc></sitemap>').join('\n') + '</sitemapindex>';
}

/** Карта отдельной справки (EXT1-4d): все языки одним файлом, у каждой страницы её языковые версии. */
export function siteSitemap(base: string, pages: DiscoveryPage[]) {
  const parts = LOCALES.map((locale) => languageSitemap(base, pages, locale)).map((doc) => doc.slice(doc.indexOf('>', doc.indexOf('<urlset')) + 1, doc.lastIndexOf('</urlset>')));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' + parts.filter(Boolean).join('\n') + '</urlset>';
}

export function languageSitemap(base: string, pages: DiscoveryPage[], locale: Locale, offset = 0) {
  const groups = new Map<string, DiscoveryPage[]>();
  for (const page of pages) {
    const group = groups.get(page.key);
    if (group) group.push(page);
    else groups.set(page.key, [page]);
  }
  const entries = pages.filter(page => page.locale === locale).slice(offset, offset + SITEMAP_SIZE).map(page => {
    const group = groups.get(page.key)!;
    const fallback = group.find(other => other.locale === X_DEFAULT_LOCALE);
    const alternates = [...group.map(other => ({ lang: other.locale as string, path: other.path })), ...(fallback ? [{ lang: 'x-default', path: fallback.path }] : [])]
      .map(other => '<xhtml:link rel="alternate" hreflang="' + other.lang + '" href="' + xmlText(absoluteUrl(base, other.path)) + '"/>').join('');
    return '<url><loc>' + xmlText(absoluteUrl(base, page.path)) + '</loc>' +
      (page.modified ? '<lastmod>' + page.modified.toISOString() + '</lastmod>' : '') + alternates + '</url>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' + entries.join('\n') + '</urlset>';
}

// Keep ample room for three alternate URLs per entry under the sitemap byte limit.
export const SITEMAP_SIZE = 5000;

/** Список пачками по size (ссылки llms-full.txt по пределу входа publicArticleLinks, Б5 решения 0513). */
export function inBatches<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let ix = 0; ix < items.length; ix += size) out.push(items.slice(ix, ix + size));
  return out;
}
