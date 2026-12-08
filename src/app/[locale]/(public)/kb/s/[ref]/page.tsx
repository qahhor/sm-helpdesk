import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, publicArticlePath, publicHomePath, publicSection, publicSectionPath } from '@/modules/hdk/api/public';
import { ArticleList } from '@/ui/reader/ArticleList';
import { Breadcrumbs } from '@/ui/reader/Breadcrumbs';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { languageLinks, publicLocations } from '@/modules/hdk/api/public';
import { breadcrumbGraph, sectionGraph, StructuredData } from '@/ui/reader/StructuredData';
import { PageTitle } from '@/ui/components/typography';

// Раздел открытой справки /{язык}/kb/s/{номер}-{slug} (веха K3, задача Б1; KB-42). Раздел ищется по номеру, slug
// сверяется: прежний и пропущенный slug отвечают 308 на действующий адрес. Раздел, не видимый посетителю, и раздел без
// видимой ему статьи: "не найдено" (решение 0231).

// Одно чтение на запрос для заголовка страницы и самой страницы (память запроса React, не кеш данных).
const load = cache((ref: string, locale: Locale) => publicSection({ ref, locale }));
const locations = cache((number: number) => publicLocations({ kind: 'section', number }));

export async function generateMetadata({ params }: PageProps<'/[locale]/kb/s/[ref]'>): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  const found = await load((await params).ref, locale);
  if (found?.kind !== 'section') return {};
  const t = await getTranslations('kbReader');
  const base = getEnv().HUB_URL;
  const copies = await locations(found.number);
  const exact = copies.find(copy => copy.locale === locale);
  // Описание для выдачи поисковиков (приёмка KA: Lighthouse SEO, meta-description).
  return { title: t('meta.page', { title: found.name }), description: t('meta.sectionDescription', { name: found.name }), alternates: { canonical: absoluteUrl(base, exact?.path ?? publicSectionPath(found.titleLocale, found.number, found.slug)), languages: languageLinks(base, copies) },
    ...(!exact ? { robots: { index: false, follow: true } } : {}) };
}

export default async function KbSectionPage({ params }: PageProps<'/[locale]/kb/s/[ref]'>) {
  const locale = (await getLocale()) as Locale;
  const found = await load((await params).ref, locale);
  if (!found) notFound();
  if (found.kind === 'moved') permanentRedirect(found.to);
  const t = await getTranslations('kbReader');
  const base = getEnv().HUB_URL;
  const url = absoluteUrl(base, publicSectionPath(locale, found.number, found.slug));
  const indexable = (await locations(found.number)).some(copy => copy.locale === locale);
  return (
    <>
      {indexable && <StructuredData nodes={[sectionGraph({ name: found.name, url }), breadcrumbGraph([
        { name: t('breadcrumbs.home'), url: absoluteUrl(base, publicHomePath(locale)) },
        ...found.crumbs.map(c => ({ name: c.name, url: absoluteUrl(base, publicSectionPath(locale, c.number, c.slug)) })), { name: found.name, url },
      ])]} />}
      <Breadcrumbs
        label={t('breadcrumbs.label')}
        items={[
          { label: t('breadcrumbs.home'), href: publicHomePath(locale) },
          ...found.crumbs.map((crumb) => ({ label: crumb.name, href: publicSectionPath(locale, crumb.number, crumb.slug) })),
          { label: found.name },
        ]}
      />
      <PageTitle className="wrap-anywhere">{found.name}</PageTitle>
      <ReaderLink href={`/${locale}/help/s/${found.number}-${found.slug}#export`} className="inline-flex min-h-11 items-center font-semibold text-link underline underline-offset-2">
        {t('export.inCabinet')}
      </ReaderLink>
      {found.children.length > 0 && (
        <section aria-labelledby="section-children" className="flex flex-col gap-3">
          <h2 id="section-children" className="text-sm font-semibold uppercase text-secondary-foreground">
            {t('section.children')}
          </h2>
          <SectionGrid items={found.children.map((card) => ({ href: publicSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
        </section>
      )}
      {found.articles.length > 0 && (
        <section aria-labelledby="section-articles" className="flex flex-col gap-3">
          <h2 id="section-articles" className="text-sm font-semibold uppercase text-secondary-foreground">
            {t('section.articles')}
          </h2>
          <ArticleList
            items={found.articles.map((card) => ({
              href: publicArticlePath(locale, card.number, card.slug),
              title: card.title,
              summary: card.summary,
              ...(card.locale !== locale ? { lang: card.locale, note: t('article.fallback', { language: t(`languages.${card.locale}`) }) } : {}),
            }))}
          />
        </section>
      )}
    </>
  );
}
