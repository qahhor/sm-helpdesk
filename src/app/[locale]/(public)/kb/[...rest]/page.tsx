import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { getEnv } from '@/env';
import { LOCALES, type Locale } from '@/i18n/locales';
import { absoluteUrl, publicArticlePath, publicHelpSite, publicPopular, publicRedirect, publicSectionPath, publicSitePath } from '@/modules/hdk/api/public';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageTitle, SectionLabel } from '@/ui/components/typography';
import { searchBoxLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { signInTicketPath } from '@/ui/kb/search-client';
import { PopularList } from '@/ui/reader/HomeBlocks';
import { SearchSlot } from '@/ui/reader/SearchSlot';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { siteAccentClass } from '@/ui/reader/SiteBand';
import { VisitorAsk } from '@/ui/reader/VisitorAsk';
import { sharePreview } from '@/ui/share/open-graph';
import { cn } from '@/ui/cn';

// Любой другой адрес под /{язык}/kb (веха K3, задача Б1; KB-42).
// 1. /{язык}/kb/{code}: главная отдельной справки (EXT1-4d, KX-2; решение 0347), если справка с таким адресом есть и
//    видна посетителю. Разделы и "Популярное" только её пространства, поиск внутри неё.
// 2. Прежний адрес из таблицы hdk_redirects отвечает 308 на действующий, остальное "не найдено". Цель, не видимая
//    посетителю, неотличима от адреса, которого нет (K-I14).

const siteOf = cache((rest: string[], locale: Locale) => (rest.length === 1 ? publicHelpSite({ code: rest[0]!, locale }) : Promise.resolve(null)));

export async function generateMetadata({ params }: PageProps<'/[locale]/kb/[...rest]'>): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  const found = await siteOf((await params).rest, locale);
  if (!found) return {};
  const base = getEnv().HUB_URL;
  const url = absoluteUrl(base, publicSitePath(locale, found.site.code));
  const t = await getTranslations('kbReader');
  const description = found.site.description || t('site.lead', { name: found.site.name });
  return {
    title: found.site.name,
    description,
    alternates: { canonical: url, languages: Object.fromEntries(LOCALES.map((other) => [other, absoluteUrl(base, publicSitePath(other, found.site.code))])) },
    ...sharePreview({ type: 'website', title: found.site.name, description, url, locale, siteName: found.site.name }),
  };
}

export default async function KbOtherAddressPage({ params }: PageProps<'/[locale]/kb/[...rest]'>) {
  const locale = (await getLocale()) as Locale;
  const { rest } = await params;
  const found = await siteOf(rest, locale);
  if (found) return <SiteHome locale={locale} site={found} />;
  const to = await publicRedirect({ path: `/${locale}/kb/${rest.join('/')}` });
  if (!to) notFound();
  permanentRedirect(to);
}

async function SiteHome({ locale, site: found }: { locale: Locale; site: NonNullable<Awaited<ReturnType<typeof publicHelpSite>>> }) {
  const t = await getTranslations('kbReader');
  const { site, home } = found;
  const popular = await publicPopular({ locale, site: site.code });
  const sections = home.spaces[0]?.sections ?? [];
  return (
    <>
      <section className={cn('flex flex-col gap-3 rounded-card p-4', siteAccentClass(site.accent))} data-testid="reader-site-hero" data-accent={site.accent} data-home-search="">
        <PageTitle className="wrap-anywhere">{site.name}</PageTitle>
        <p>{site.description || t('site.lead', { name: site.name })}</p>
        <SearchSlot>
          <SearchBox zone="site" locale={locale} labels={await searchBoxLabels()} site={site.code} />
        </SearchSlot>
      </section>
      {sections.length === 0 ? (
        <EmptyState withTez tezPose="krylyaSlozheny" title={t('home.empty.title')} text={t('home.empty.text')} />
      ) : (
        <section aria-labelledby="site-sections" className="flex flex-col gap-3" data-testid="reader-space">
          <SectionLabel id="site-sections">{t('home.sections')}</SectionLabel>
          <SectionGrid items={sections.map((card) => ({ href: publicSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
        </section>
      )}
      {popular.length > 0 && (
        <PopularList
          title={t('home.popular')}
          items={popular.map((card) => ({ href: publicArticlePath(locale, card.number, card.slug), title: card.title, summary: card.summary, ...(card.locale !== locale ? { lang: card.locale } : {}) }))}
        />
      )}
      <section aria-labelledby="site-home-ask" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-border bg-card p-4" data-testid="reader-home-ask" data-own-ask="">
        <p id="site-home-ask" className="font-semibold">
          {t('ask.title')}
        </p>
        <VisitorAsk href={signInTicketPath(locale)} label={t('ask.button')} note={t('ask.note')} />
      </section>
    </>
  );
}
