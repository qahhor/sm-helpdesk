import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { clientReleases } from '@/modules/hdk/api/release-reader';
import { requireClientActor } from '@/modules/hdu/api';
import { Button } from '@/ui/components/button';
import { ReleaseList } from '@/ui/reader/ReleaseList';
import { changeSubscription } from './actions';

export const generateMetadata = localizedTitle('releaseReader.title');

export default async function ClientReleasesPage() {
  const t = await getTranslations();
  const { items, subscribed } = await clientReleases(await requireClientActor(), { locale: await getLocale() });
  return <section className="flex flex-col gap-4">
    <ReleaseList items={items} base="/help/releases" labels={t.raw('releaseReader')} personal />
    <form action={changeSubscription.bind(null, !subscribed)}>
      <Button type="submit" variant="secondary">{t(subscribed ? 'releaseReader.unsubscribe' : 'releaseReader.subscribe')}</Button>
    </form>
  </section>;
}
