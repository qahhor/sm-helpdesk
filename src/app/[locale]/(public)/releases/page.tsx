import { getLocale, getTranslations } from 'next-intl/server';
import { publicReleases } from '@/modules/hdk/api/public';
import { ReleaseList } from '@/ui/reader/ReleaseList';

export default async function ReleasesPage() {
  const t = await getTranslations();
  const locale = await getLocale();
  const items = await publicReleases({ locale });
  return <><ReleaseList items={items} base="/releases" labels={t.raw('releaseReader')} />
    <a className="text-link underline" type="application/rss+xml" href={`/${locale}/releases/feed.xml`}>{t('releaseReader.feed')}</a>
  </>;
}
