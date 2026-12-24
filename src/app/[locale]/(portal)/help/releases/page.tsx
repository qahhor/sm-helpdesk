import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { filterList, listQuery } from '@/lib/list-search';
import { getLocale, getTranslations } from 'next-intl/server';
import { clientReleases } from '@/modules/hdk/api/release-reader';
import { requireClientActor } from '@/modules/hdu/api';
import { Button } from '@/ui/components/button';
import { ReleaseList } from '@/ui/reader/ReleaseList';
import { changeSubscription } from './actions';

export const generateMetadata = localizedTitle('releaseReader.title');

export default async function ClientReleasesPage({searchParams}: { searchParams: Promise<{ find?: string }> }) {
  const find = listQuery(await searchParams);
  const t = await getTranslations();
  const { items: unfilteredItems, subscribed } = await clientReleases(await requireClientActor(), { locale: await getLocale() });
  const items = filterList(unfilteredItems, find, (row) => [row.version, row.title, row.intro]);
  return <section className="flex flex-col gap-4">
    <SearchField q={find} name="find" total={items.length} /><ReleaseList items={items} base="/help/releases" labels={t.raw('releaseReader')} personal />
    <form action={changeSubscription.bind(null, !subscribed)}>
      <Button type="submit" variant="secondary">{t(subscribed ? 'releaseReader.unsubscribe' : 'releaseReader.subscribe')}</Button>
    </form>
  </section>;
}
