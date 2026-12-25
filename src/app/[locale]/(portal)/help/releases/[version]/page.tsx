import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { clientReleasePreview } from '@/modules/hdk/api/release-reader';
import { PRODUCT_VERSION_PATTERN } from '@/modules/hdk/api/constants';
import { requireClientActor } from '@/modules/hdu/api';
import { ReleaseContent } from '@/ui/reader/ReleaseContent';
import { ReadReceipt } from '../ReadReceipt';

export const generateMetadata = localizedTitle('releaseReader.title');

export default async function ClientReleasePage({ params }: { params: Promise<{ version: string }> }) {
  const { version } = await params;
  if (!PRODUCT_VERSION_PATTERN.test(version)) notFound();
  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const release = await clientReleasePreview(await requireClientActor(), { version, locale });
  if (!release) notFound();
  return <section className="flex flex-col gap-4">
    {!release.read && <ReadReceipt version={version} />}
    <Link href="/help/releases" className="text-link underline">{t('releaseReader.back')}</Link>
    <ReleaseContent release={release} labels={t.raw('releaseReader')} locale={locale} />
  </section>;
}
