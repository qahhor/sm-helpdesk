import { getLocale, getTranslations } from 'next-intl/server';
import { publicReleases } from '@/modules/hdk/api/public';
import { ReleaseList } from '@/ui/reader/ReleaseList';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, indexHomes, languageLinks, publicReleasesPath } from '@/modules/hdk/api/public';

export async function generateMetadata() {
  const locale = (await getLocale()) as Locale;
  const base = getEnv().HUB_URL;
  const t = await getTranslations('releaseReader');
  return { title: t('title'), alternates: { canonical: absoluteUrl(base, publicReleasesPath(locale)), languages: languageLinks(base, indexHomes().filter(page => page.key === 'releases')) } };
}

export default async function ReleasesPage() {
  const t = await getTranslations();
  const locale = await getLocale();
  const items = await publicReleases({ locale });
  return <><ReleaseList items={items} base="/releases" labels={t.raw('releaseReader')} />
    <a className="text-link underline" type="application/rss+xml" href={`/${locale}/releases/feed.xml`}>{t('releaseReader.feed')}</a>
  </>;
}
