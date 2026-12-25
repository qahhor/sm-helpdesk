import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { formatDate } from '@/i18n/format';
import { LOCALES, type Locale } from '@/i18n/locales';
import { absoluteUrl, publicArticlePath, type publicHelpSite, publicHost, publicPopular, publicReleasePath, publicReleases, publicReleasesPath, publicSectionPath, publicSitePath } from '@/modules/hdk/api/public';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageTitle, SectionLabel } from '@/ui/components/typography';
import { searchBoxLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { signInTicketPath } from '@/ui/kb/search-client';
import { ApiNavList } from '@/ui/reader/ApiNav';
import { PopularList, WhatsNew } from '@/ui/reader/HomeBlocks';
import { SearchSlot } from '@/ui/reader/SearchSlot';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { siteAccentClass } from '@/ui/reader/SiteBand';
import { VisitorAsk } from '@/ui/reader/VisitorAsk';
import { sharePreview } from '@/ui/share/open-graph';

// Главная сайта базы (решение 0347; план HDK3, Д2 и Д4): на портале /{язык}/kb/{код}, на своём домене /{язык}. Какие
// блоки показать, задаёт управляющий базой; у документации API вместо разделов дерево методов.

type Site = NonNullable<Awaited<ReturnType<typeof publicHelpSite>>>;

export async function siteHomeMetadata({ site }: Site, locale: Locale): Promise<Metadata> {
  const t = await getTranslations('kbReader');
  const { base, path } = await publicHost();
  const at = (other: Locale) => absoluteUrl(base, path(publicSitePath(other, site.code)));
  const description = site.description || t('site.lead', { name: site.name });
  return {
    title: site.name,
    description,
    alternates: { canonical: at(locale), languages: Object.fromEntries(LOCALES.map((other) => [other, at(other)])) },
    ...sharePreview({ type: 'website', title: site.name, description, url: at(locale), locale, siteName: site.name }),
  };
}

export async function SiteHome({ locale, site: found }: { locale: Locale; site: Site }) {
  const t = await getTranslations('kbReader');
  const { site, home } = found;
  const blocks = new Set(site.homeBlocks);
  const [popular, releases] = await Promise.all([blocks.has('popular') ? publicPopular({ locale, site: site.code }) : [], blocks.has('releases') ? publicReleases({ locale }) : []]);
  const releaseText = await getTranslations('releaseReader');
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
      {found.api && found.api.articles.length + found.api.sections.length > 0 ? (
        <Card asChild className="p-3"><nav aria-label={t('api.nav')}>
          <ApiNavList tree={found.api} locale={locale} openAll={found.api.sections.reduce((sum, section) => sum + section.articles.length, 0) <= 40} hrefOf={(item) => publicArticlePath(locale, item.number, item.slug)} />
        </nav></Card>
      ) : !blocks.has('sections') ? null : sections.length === 0 ? (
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
      {releases.length > 0 && (
        <WhatsNew
          title={releaseText('title')}
          releaseLabel={t.raw('home.release') as string}
          all={{ href: publicReleasesPath(locale), label: releaseText('back') }}
          items={releases.slice(0, 2).map((item) => ({ href: publicReleasePath(locale, item.version), version: item.version, date: formatDate(new Date(item.releasedAt), locale), title: item.title, ...(item.locale !== locale ? { lang: item.locale } : {}) }))}
        />
      )}
      {blocks.has('ask') && (
      <Card asChild className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4"><section aria-labelledby="site-home-ask" data-testid="reader-home-ask" data-own-ask="">
        <p id="site-home-ask" className="font-semibold">
          {t('ask.title')}
        </p>
        <VisitorAsk href={signInTicketPath(locale)} label={t('ask.button')} note={t('ask.note')} />
      </section></Card>
      )}
    </>
  );
}
