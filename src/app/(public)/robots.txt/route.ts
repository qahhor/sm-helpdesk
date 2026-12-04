import { getEnv } from '@/env';
import { LOCALES } from '@/i18n/locales';
import { absoluteUrl, discoveryResponse } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

export function GET() {
  const privateRoots = ['agent', 'help', 'staff', 'login', 'tickets', 'org', 'settings', 'notifications', 'announcements', 'ideas', 'problems', 'embed', 'dev', 'invite'];
  const rules = ['User-agent: *', 'Disallow: /api/', ...privateRoots.map(root => 'Disallow: /' + root)];
  for (const locale of LOCALES) {
    rules.push('Allow: /' + locale + '/kb', 'Allow: /' + locale + '/releases', 'Disallow: /' + locale + '/');
  }
  rules.push('Sitemap: ' + absoluteUrl(getEnv().HUB_URL, '/sitemap.xml'));
  return discoveryResponse(rules.join('\n') + '\n', 'text/plain');
}
