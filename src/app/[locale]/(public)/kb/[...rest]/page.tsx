import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { cache } from 'react';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, publicHelpSite, publicRedirect, siteBaseUrl } from '@/modules/hdk/api/public';
import { SiteHome, siteHomeMetadata } from '../_site/SiteHome';

// Любой другой адрес под /{язык}/kb (веха K3, задача Б1; KB-42).
// 1. /{язык}/kb/{code}: главная отдельной справки (EXT1-4d, KX-2; решение 0347), если справка с таким адресом есть и
//    видна посетителю. Разделы и "Популярное" только её пространства, поиск внутри неё.
// 2. Прежний адрес из таблицы hdk_redirects отвечает 308 на действующий, остальное "не найдено". Цель, не видимая
//    посетителю, неотличима от адреса, которого нет (K-I14).

const siteOf = cache((rest: string[], locale: Locale) => (rest.length === 1 ? publicHelpSite({ code: rest[0]!, locale }) : Promise.resolve(null)));

export async function generateMetadata({ params }: PageProps<'/[locale]/kb/[...rest]'>): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  const found = await siteOf((await params).rest, locale);
  if (!found) return {};
  return siteHomeMetadata(found, locale);
}

export default async function KbOtherAddressPage({ params }: PageProps<'/[locale]/kb/[...rest]'>) {
  const locale = (await getLocale()) as Locale;
  const { rest } = await params;
  const found = await siteOf(rest, locale);
  if (found) {
    // У базы со своим работающим доменом главная живёт на нём (план HDK3, Д5).
    if (found.site.domain) permanentRedirect(absoluteUrl(siteBaseUrl(getEnv().HUB_URL, found.site.domain), `/${locale}`));
    return <SiteHome locale={locale} site={found} />;
  }
  const to = await publicRedirect({ path: `/${locale}/kb/${rest.join('/')}` });
  if (!to) notFound();
  permanentRedirect(to);
}
