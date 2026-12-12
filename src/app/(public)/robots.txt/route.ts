import { getEnv } from '@/env';
import { LOCALES } from '@/i18n/locales';
import { absoluteUrl, discoveryResponse, publicSiteCodes, publicSiteSitemapPath } from '@/modules/hdk/api/public';
import { CLOSED_ROBOTS_TXT, NOINDEX_HEADER } from '@/security/indexing';

export const dynamic = 'force-dynamic';

export async function GET() {
  const env = getEnv();
  // Стенд (PUBLIC_INDEXING=false, план KB1, решение 9): всё закрыто, карты сайта нет. Адрес .txt прокси не проходит,
  // поэтому заголовок ставит сам обработчик.
  if (!env.PUBLIC_INDEXING) {
    const closed = discoveryResponse(CLOSED_ROBOTS_TXT, 'text/plain');
    closed.headers.set(NOINDEX_HEADER.key, NOINDEX_HEADER.value);
    return closed;
  }
  const privateRoots = ['agent', 'help', 'staff', 'login', 'tickets', 'org', 'settings', 'notifications', 'announcements', 'ideas', 'problems', 'embed', 'dev', 'invite'];
  const rules = ['User-agent: *', 'Disallow: /api/', ...privateRoots.map(root => 'Disallow: /' + root)];
  for (const locale of LOCALES) {
    rules.push('Allow: /' + locale + '/kb', 'Allow: /' + locale + '/releases', 'Disallow: /' + locale + '/');
  }
  rules.push('Sitemap: ' + absoluteUrl(env.HUB_URL, '/sitemap.xml'));
  // Отдельные справки (EXT1-4d, решение 0347): своя карта у каждой, файлы /sites/{code}/ открыты.
  for (const code of await publicSiteCodes()) rules.push('Sitemap: ' + absoluteUrl(env.HUB_URL, publicSiteSitemapPath(code)));
  return discoveryResponse(rules.join('\n') + '\n', 'text/plain');
}
