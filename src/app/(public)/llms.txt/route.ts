import { getEnv } from '@/env';
import { LOCALES } from '@/i18n/locales';
import { absoluteUrl, discoveryResponse, publicHomePath, publicSectionLocations } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

export async function GET() {
  const base = getEnv().HUB_URL;
  const sections = await publicSectionLocations();
  const lines = ['# Smartup Help'];
  for (const locale of LOCALES) {
    lines.push('', '## ' + locale.toUpperCase(), '', '- [Smartup Help (' + locale + ')](' + absoluteUrl(base, publicHomePath(locale)) + ')');
    for (const section of sections.filter(section => section.locale === locale)) {
      const title = section.title.replace(/[\r\n]/g, ' ').replace(/[\\[\]<>]/g, '\\$&');
      lines.push('- [' + title + '](' + absoluteUrl(base, section.path) + ')');
    }
  }
  return discoveryResponse(lines.join('\n') + '\n', 'text/plain');
}
