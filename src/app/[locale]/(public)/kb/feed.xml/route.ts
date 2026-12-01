import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { publicFeedResponse } from '@/modules/hdk/api/public';

// Лента RSS открытой справки /{язык}/kb/feed.xml (веха K3, задача Г2; KB-30, K-I10): свежие публичные статьи языка
// адреса. Сессию не читает и кук не ставит: адрес с окончанием .xml прокси не проходит вовсе (src/proxy.ts, matcher).
// Тексты канала из messages/*.json; записи и XML строит publicFeedResponse. Неверный язык: 404.
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, ctx: RouteContext<'/[locale]/kb/feed.xml'>): Promise<Response> {
  const { locale } = await ctx.params;
  if (!isLocale(locale)) return publicFeedResponse({ locale }, { title: '', description: '' });
  const t = await getTranslations({ locale, namespace: 'kbReader.feed' });
  return publicFeedResponse({ locale }, { title: t('title'), description: t('description') });
}
