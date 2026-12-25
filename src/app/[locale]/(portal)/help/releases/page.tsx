import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { filterList, listQuery } from '@/lib/list-search';
import { getLocale, getTranslations } from 'next-intl/server';
import { clientReleases } from '@/modules/hdk/api/release-reader';
import { requireClientActor } from '@/modules/hdu/api';
import { Button } from '@/ui/components/button';
import type { Locale } from '@/i18n/locales';
import { filterReleases, releaseFilterOf } from '@/modules/hdk/api/constants';
import { listActiveModules } from '@/modules/hdr/api';
import { ReleaseFilters } from '@/ui/reader/ReleaseFilters';
import { ReleaseList } from '@/ui/reader/ReleaseList';
import { changeSubscription } from './actions';

export const generateMetadata = localizedTitle('releaseReader.title');

export default async function ClientReleasesPage({searchParams}: { searchParams: Promise<{ find?: string; kind?: string; module?: string }> }) {
  const params = await searchParams;
  const find = listQuery(params);
  const filter = releaseFilterOf(params);
  const locale = (await getLocale()) as Locale;
  const client = await requireClientActor();
  const t = await getTranslations();
  const { items: unfilteredItems, subscribed } = await clientReleases(client, { locale });
  const moduleIds = new Set(unfilteredItems.flatMap((item) => item.moduleIds));
  const modules = (await listActiveModules(client.actor, locale)).filter((item) => moduleIds.has(item.moduleId));
  const items = filterList(filterReleases(unfilteredItems, filter), find, (row) => [row.version, row.title, row.intro]);
  return <section className="flex flex-col gap-4">
    <SearchField q={find} name="find" total={items.length} /><ReleaseList items={items} base="/help/releases" labels={t.raw('releaseReader')} locale={locale} filtered={items.length < unfilteredItems.length} personal
      filters={<ReleaseFilters base="/help/releases" find={find} filter={filter} modules={modules} labels={t.raw('releaseReader')} />} />
    <form action={changeSubscription.bind(null, !subscribed)}>
      <Button type="submit" variant="secondary">{t(subscribed ? 'releaseReader.unsubscribe' : 'releaseReader.subscribe')}</Button>
    </form>
  </section>;
}
