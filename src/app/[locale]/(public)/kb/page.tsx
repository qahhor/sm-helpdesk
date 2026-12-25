import { getLocale, getTranslations } from 'next-intl/server';
import { cache, Suspense } from 'react';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { publicHelpSite, publicHome, publicHost, publicSites, publicPopular, publicReleasePath, publicReleases, publicReleasesPath, publicArticlePath, publicSectionPath } from '@/modules/hdk/api/public';
import { EmptyState } from '@/ui/components/EmptyState';
import { searchBoxLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { signInTicketPath } from '@/ui/kb/search-client';
import { TezTip } from '@/ui/components/TezTip';
import { PopularList, WhatsNew } from '@/ui/reader/HomeBlocks';
import { SearchSlot } from '@/ui/reader/SearchSlot';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { VisitorAsk } from '@/ui/reader/VisitorAsk';
import { getEnv } from '@/env';
import { sharePreview } from '@/ui/share/open-graph';
import { searchDescription } from '@/ui/share/search-description';
import { homeGraph, StructuredData } from '@/ui/reader/StructuredData';
import { absoluteUrl, indexHomes, languageLinks, publicHomePath, publicPopularQueries, publicSearchPath } from '@/modules/hdk/api/public';
import { PageTitle, SectionLabel } from '@/ui/components/typography';
import { SiteHome, siteHomeMetadata } from './_site/SiteHome';

/** Выпусков в блоке "Что нового" (макет 18.9). */
const RELEASES_ON_HOME = 2;

/** На домене базы главная это сайт этой базы (план HDK3, Д4). */
const hostHome = cache(async (locale: Locale) => {
  const { site } = await publicHost();
  return site ? publicHelpSite({ code: site.code, locale }) : null;
});

export async function generateMetadata() {
  const locale = (await getLocale()) as Locale;
  const own = await hostHome(locale);
  if (own) return siteHomeMetadata(own, locale);
  const base = getEnv().HUB_URL;
  // Описание для выдачи поисковиков (приёмка KA: Lighthouse SEO, meta-description).
  const t = await getTranslations('kbReader');
  const url = absoluteUrl(base, publicHomePath(locale));
  // Превью ссылки в мессенджерах (план KB1, решение 8): картинку даёт opengraph-image маршрута.
  // Узбекская главная: описание и вариант старой записью латиницы (IMP2-в, решение 0328).
  return { description: searchDescription(locale, t('home.lead')), alternates: { canonical: url, languages: languageLinks(base, indexHomes().filter(page => page.key === 'help')) },
    ...sharePreview({ type: 'website', title: t('meta.title'), description: t('home.lead'), url, locale, siteName: t('meta.title') }) };
}

// Главная открытой справки по макету 18.9 (веха K3, задача Б1; план KB1, решение 7): заголовок и строка поиска в теле
// (data-home-search: строка в шапке на главной скрыта, поле поиска одно), разделы публичных пространств со счётчиками
// статей, видимых посетителю, "Популярное" (publicPopular: порядок app.kb_public_popular, текст копий от посетителя),
// "Что нового" (два последних выпуска и "Все релизы"), "Не нашли ответ?" (data-own-ask: блок подвала тогда скрыт).
// Первый экран на токенах, без градиента (решение 0229). Пустая справка: EmptyState с крупным Тезом "крылья сложены" (ТЗ 8.13).
export default async function KbHomePage() {
  const releases = await getTranslations('releaseReader');
  const locale = (await getLocale()) as Locale;
  const own = await hostHome(locale);
  if (own) return <SiteHome locale={locale} site={own} />;
  const t = await getTranslations('kbReader');
  const [home, popular, published, often, sites] = await Promise.all([publicHome({ locale }), publicPopular({ locale }), publicReleases({ locale }), publicPopularQueries(locale), publicSites(locale)]);
  const spaces = home.spaces.filter((space) => space.sections.length > 0);
  const latest = published.slice(0, RELEASES_ON_HOME);
  // Пустая справка только когда посетителю нечего показать: статьи без раздела всё равно бывают в "Популярном"
  // (сверка с холстом 14.12, решение 0389 п. 24), и "Статей пока нет" над списком статей вводило в заблуждение.
  const nothing = spaces.length === 0 && popular.length === 0 && latest.length === 0;
  const base = getEnv().HUB_URL;
  return (
    <>
      {/* Компания Smartup и сайт справки с поиском для поисковиков и AI (план IMP2, решение 6). */}
      <StructuredData
        nodes={homeGraph({ base, homeUrl: absoluteUrl(base, publicHomePath(locale)), siteName: t('meta.title'), locale, searchUrl: absoluteUrl(base, publicSearchPath(locale)) })}
      />
      <section className="flex flex-col gap-3" data-testid="reader-hero" data-home-search="">
        <PageTitle size="hero" className="wrap-anywhere">
          {t('home.title')}
        </PageTitle>
        <p className="text-secondary-foreground">{t('home.lead')}</p>
        <SearchSlot>
          {/* Ориентир "поиск" на странице один: строка в шапке на главной скрыта (находка U-M2, план KB1). */}
          <SearchBox zone="site" locale={locale} labels={await searchBoxLabels()} hero />
        </SearchSlot>
        {/* "Часто ищут" (холст, экран "Справка"; решение 0389 п. 29): фразы администратора ссылками на поиск. */}
        {often.length > 0 && (
          <nav aria-labelledby="kb-often" className="flex flex-wrap items-center gap-2 text-sm" data-testid="kb-often">
            <span id="kb-often" className="text-secondary-foreground">
              {t('home.often')}
            </span>
            {often.map((query) => (
              <a
                key={query}
                href={`${publicSearchPath(locale)}?${new URLSearchParams({ q: query })}`}
                className="inline-flex min-h-target items-center rounded-chip border border-input bg-card px-4 font-semibold text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                {query}
              </a>
            ))}
          </nav>
        )}
      </section>
      {nothing ? (
        <EmptyState withTez tezPose="krylyaSlozheny" title={t('home.empty.title')} text={t('home.empty.text')} />
      ) : (
        spaces.map((space) => (
          <section key={space.code} aria-labelledby={`space-${space.code}`} className="flex flex-col gap-3" data-testid="reader-space">
            <SectionLabel id={`space-${space.code}`}>{spaces.length > 1 ? space.name : t('home.sections')}</SectionLabel>
            {/* Карточки уже в HTML. React может подключить их ссылки отдельно от строки поиска. */}
            <Suspense>
              <SectionGrid items={space.sections.map((card) => ({ href: publicSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
            </Suspense>
          </section>
        ))
      )}
      {/* Отдельные справки (план HDK3, Е3): с общей главной в одно нажатие. */}
      {sites.length > 0 && (
        <section aria-labelledby="kb-sites" className="flex flex-col gap-3" data-testid="reader-sites">
          <SectionLabel id="kb-sites">{t('home.sites')}</SectionLabel>
          <SectionGrid testId="reader-sites-list" items={sites.map((site) => ({ href: site.href, name: site.name, count: site.description }))} />
        </section>
      )}
      {(popular.length > 0 || latest.length > 0) && (
        <div className="grid grid-cols-1 items-start gap-4 tablet:grid-cols-2">
          <PopularList
            title={t('home.popular')}
            items={popular.map((card) => ({
              href: publicArticlePath(locale, card.number, card.slug),
              title: card.title,
              summary: card.summary,
              ...(card.locale !== locale ? { lang: card.locale } : {}),
            }))}
          />
          <WhatsNew
            title={releases('title')}
            releaseLabel={t.raw('home.release') as string}
            all={{ href: publicReleasesPath(locale), label: releases('back') }}
            items={latest.map((item) => ({
              href: publicReleasePath(locale, item.version),
              version: item.version,
              date: formatDate(new Date(item.releasedAt), locale),
              title: item.title,
              ...(item.locale !== locale ? { lang: item.locale } : {}),
            }))}
          />
        </div>
      )}
      {/* "Не нашли ответ?" полосой Теза (план U2, шаг U2-5а; холст, метка Г5). */}
      <section aria-label={t('ask.title')} data-testid="reader-home-ask" data-own-ask="">
        <TezTip lead={t('ask.title')} text={t('home.askText')} action={<VisitorAsk href={signInTicketPath(locale)} label={t('ask.button')} variant="primary" />} />
      </section>
    </>
  );
}
