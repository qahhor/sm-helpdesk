import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { publicRelease } from '@/modules/hdk/api/public';
import { ReleaseContent } from '@/ui/reader/ReleaseContent';

export default async function PublicReleasePage({ params }: { params: Promise<{ version: string }> }) {
  const t = await getTranslations();
  const release = await publicRelease({ version: (await params).version, locale: await getLocale() });
  if (!release) notFound();
  return <>
    <Link href="/releases" className="text-link underline">{t('releaseReader.back')}</Link>
    <ReleaseContent release={release} labels={t.raw('releaseReader')} />
  </>;
}
