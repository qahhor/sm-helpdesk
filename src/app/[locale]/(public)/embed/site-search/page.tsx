import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { searchBoxLabels, searchResultsLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { SearchResults } from '@/ui/kb/SearchResults';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('kb.search.page');
  return { title: t('meta'), robots: { index: false, follow: false } };
}

export default async function SiteSearchPage() {
  const locale = (await getLocale()) as Locale;
  const [box, results] = await Promise.all([searchBoxLabels(), searchResultsLabels()]);
  return (
    <main data-zone="client" className="mx-auto flex min-h-dvh w-full max-w-prose flex-col gap-4 bg-background p-4 text-foreground">
      <SearchBox zone="site" locale={locale} labels={box} embedded />
      <SearchResults zone="site" locale={locale} labels={results} botSiteKey={getEnv().TURNSTILE_SITE_KEY} embedded />
    </main>
  );
}
