import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { publicRelease } from '@/modules/hdk/api/public';
import { ReleaseContent } from '@/ui/reader/ReleaseContent';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, languageLinks, publicLocations, publicReleasePath, publicReleasesPath } from '@/modules/hdk/api/public';
import { breadcrumbGraph, StructuredData } from '@/ui/reader/StructuredData';
import { cache } from 'react';

const load = cache((version: string, locale: string) => publicRelease({ version, locale }));
type Params = { params: Promise<{ version: string }> };

export async function generateMetadata({ params }: Params) {
  const locale = await getLocale();
  const version = (await params).version;
  const release = await load(version, locale);
  if (!release) return {};
  const base = getEnv().HUB_URL;
  return { title: release.title, description: release.intro || undefined,
    alternates: { canonical: absoluteUrl(base, publicReleasePath(release.locale, version)), languages: languageLinks(base, await publicLocations({ kind: 'release', version })) },
    ...(release.locale !== locale ? { robots: { index: false, follow: true } } : {}) };
}

export default async function PublicReleasePage({ params }: { params: Promise<{ version: string }> }) {
  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const release = await load((await params).version, locale);
  if (!release) notFound();
  const base = getEnv().HUB_URL;
  const url = absoluteUrl(base, publicReleasePath(release.locale, release.version));
  return <>
    {locale === release.locale && <StructuredData nodes={[{ '@type': 'TechArticle', headline: release.title, inLanguage: locale, url, version: release.version,
      description: release.intro || undefined, datePublished: new Date(release.releasedAt).toISOString() },
      breadcrumbGraph([{ name: t('releaseReader.title'), url: absoluteUrl(base, publicReleasesPath(locale)) }, { name: release.title, url }])]} />}
    <Link href="/releases" className="text-link underline">{t('releaseReader.back')}</Link>
    <ReleaseContent release={release} labels={t.raw('releaseReader')} />
  </>;
}
