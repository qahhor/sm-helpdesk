import { getLocale, getTranslations } from 'next-intl/server';
import { SearchField } from '@/ui/components/SearchField';
import { filterList, listQuery } from '@/lib/list-search';
import { publicReleases } from '@/modules/hdk/api/public';
import { ReleaseList } from '@/ui/reader/ReleaseList';
import type { Locale } from '@/i18n/locales';
import { ReleaseFilters } from '@/ui/reader/ReleaseFilters';
import { filterReleases, publicReleaseModules, releaseFilterOf, publicHost, absoluteUrl, indexHomes, languageLinks, publicReleasesPath } from '@/modules/hdk/api/public';

export async function generateMetadata() {
  const locale = (await getLocale()) as Locale;
  const { base } = await publicHost();
  const t = await getTranslations('releaseReader');
  return { title: t('title'), alternates: { canonical: absoluteUrl(base, publicReleasesPath(locale)), languages: languageLinks(base, indexHomes().filter(page => page.key === 'releases')) } };
}

export default async function ReleasesPage({searchParams}: { searchParams: Promise<{ find?: string; kind?: string; module?: string }> }) {
  const params = await searchParams;
  const find = listQuery(params);
  const filter = releaseFilterOf(params);
  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const unfilteredItems = await publicReleases({ locale });
  const items = filterList(filterReleases(unfilteredItems, filter), find, (row) => [row.version, row.title, row.intro]);
  return <><SearchField q={find} name="find" total={items.length} /><ReleaseList items={items} base="/releases" labels={t.raw('releaseReader')} locale={locale} filtered={items.length < unfilteredItems.length}
    filters={<ReleaseFilters base="/releases" find={find} filter={filter} modules={await publicReleaseModules(locale, unfilteredItems.flatMap((item) => item.moduleIds))} labels={t.raw('releaseReader')} />} />
    <a className="text-link underline" type="application/rss+xml" href={`/${locale}/releases/feed.xml`}>{t('releaseReader.feed')}</a>
  </>;
}
