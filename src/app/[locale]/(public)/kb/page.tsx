import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { publicHome, publicSectionPath } from '@/modules/hdk/api/public';
import { EmptyState } from '@/ui/components/EmptyState';
import { searchBoxLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { SearchSlot } from '@/ui/reader/SearchSlot';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { getEnv } from '@/env';
import { absoluteUrl, indexHomes, languageLinks, publicHomePath } from '@/modules/hdk/api/public';
import { PageTitle } from '@/ui/components/typography';

export async function generateMetadata() {
  const locale = (await getLocale()) as Locale;
  const base = getEnv().HUB_URL;
  // Описание для выдачи поисковиков (приёмка KA: Lighthouse SEO, meta-description).
  const t = await getTranslations('kbReader');
  return { description: t('home.lead'), alternates: { canonical: absoluteUrl(base, publicHomePath(locale)), languages: languageLinks(base, indexHomes().filter(page => page.key === 'help')) } };
}

// Главная открытой справки (ТЗ 18.9; веха K3, задача Б1): заголовок, место строки поиска и разделы публичных
// пространств со счётчиками статей, видимых посетителю. Первый экран на токенах, без градиента (решение 0229).
// Блоки "Популярное" и "Что нового" строят K8 и K6.
export default async function KbHomePage() {
  const releases = await getTranslations('releaseReader');
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('kbReader');
  const home = await publicHome({ locale });
  const spaces = home.spaces.filter((space) => space.sections.length > 0);
  return (
    <>
      <section className="flex flex-col gap-3" data-testid="reader-hero">
        <PageTitle className="wrap-anywhere">{t('home.title')}</PageTitle>
        <p className="text-secondary-foreground">{t('home.lead')}</p>
        {/* Цель касания не меньше 44 px и не шире текста (приёмка KA, kb-reading.spec.ts). */}
        <a href={`/${locale}/releases`} className="inline-flex min-h-11 items-center self-start text-link underline">{releases('title')}</a>
        <SearchSlot>
          {/* Ориентир "поиск" на странице один: строка в шапке (находка U-M2). */}
          <SearchBox zone="site" locale={locale} labels={await searchBoxLabels()} landmark={false} />
        </SearchSlot>
      </section>
      {spaces.length === 0 ? (
        <EmptyState title={t('home.empty.title')} text={t('home.empty.text')} />
      ) : (
        spaces.map((space) => (
          <section key={space.code} aria-labelledby={`space-${space.code}`} className="flex flex-col gap-3" data-testid="reader-space">
            <h2 id={`space-${space.code}`} className="text-sm font-semibold uppercase text-secondary-foreground">
              {spaces.length > 1 ? space.name : t('home.sections')}
            </h2>
            <SectionGrid items={space.sections.map((card) => ({ href: publicSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
          </section>
        ))
      )}
    </>
  );
}
