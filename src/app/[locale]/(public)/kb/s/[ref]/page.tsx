import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { sharePreview } from '@/ui/share/open-graph';
import { sectionMetaDescription } from '@/ui/share/search-description';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, publicArticlePath, publicHomePath, publicHost, publicNav, publicSection, publicSectionPath, publicSitePath } from '@/modules/hdk/api/public';
import { searchBoxLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { SiteBand } from '@/ui/reader/SiteBand';
import { ArticleCard, SectionHead } from '@/ui/reader/ArticleList';
import { Breadcrumbs } from '@/ui/reader/Breadcrumbs';
import { ReaderNavLayout, ReaderNavList } from '@/ui/reader/ReaderNav';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { languageLinks, publicLocations } from '@/modules/hdk/api/public';
import { breadcrumbGraph, sectionGraph, StructuredData } from '@/ui/reader/StructuredData';
import { PageTitle, SectionLabel } from '@/ui/components/typography';
import { EmptyState } from '@/ui/components/EmptyState';
import { sectionIsEmpty } from '@/ui/reader/section-empty';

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
  const { base, path } = await publicHost();
  const copies = (await locations(found.number)).map((copy) => ({ ...copy, path: path(copy.path) }));
  const exact = copies.find(copy => copy.locale === locale);
  // Описание для выдачи поисковиков (приёмка KA: Lighthouse SEO, meta-description).
  const canonical = absoluteUrl(base, exact?.path ?? path(publicSectionPath(found.titleLocale, found.number, found.slug)));
  // Описание раздела вместо шаблона, если оно есть (план IMP2, решение 10); у узбекской страницы с вариантом старой
  // записью латиницы (IMP2-в, решение 0328). Превью в мессенджерах берёт текст без варианта: его видит человек.
  const visible = found.description ?? t('meta.sectionDescription', { name: found.name });
  const description = sectionMetaDescription(found.titleLocale, found.description, t('meta.sectionDescription', { name: found.name }));
  return { title: t('meta.page', { title: found.name }), description, alternates: { canonical, languages: languageLinks(base, copies) },
    // Превью ссылки в мессенджерах (план KB1, решение 8).
    ...sharePreview({ type: 'website', title: found.name, description: visible, url: canonical, locale: exact ? locale : found.titleLocale, siteName: t('meta.title') }),
    ...(!exact ? { robots: { index: false, follow: true } } : {}) };
}

export default async function KbSectionPage({ params }: PageProps<'/[locale]/kb/s/[ref]'>) {
  const locale = (await getLocale()) as Locale;
  const found = await load((await params).ref, locale);
  if (!found) notFound();
  if (found.kind === 'moved') permanentRedirect(found.to);
  const t = await getTranslations('kbReader');
  const empty = sectionIsEmpty(found);
  const { base, path } = await publicHost();
  const url = absoluteUrl(base, path(publicSectionPath(locale, found.number, found.slug)));
  const indexable = (await locations(found.number)).some(copy => copy.locale === locale);
  const tree = await publicNav({ space: found.space.code, section: found.number, locale });
  // Раздел отдельной справки (EXT1-4d, решение 0347): полоса справки с поиском в ней, крошки начинаются с её главной.
  const home = found.site ? { name: found.site.name, path: publicSitePath(locale, found.site.code) } : { name: t('breadcrumbs.home'), path: publicHomePath(locale) };
  return (
    <>
      {found.site && <SiteBand name={found.site.name} href={home.path} accent={found.site.accent} search={<SearchBox zone="site" locale={locale} labels={await searchBoxLabels()} site={found.site.code} />} />}
      {indexable && <StructuredData nodes={[sectionGraph({ name: found.name, url, locale: found.titleLocale, description: found.description }), breadcrumbGraph([
        { name: home.name, url: absoluteUrl(base, path(home.path)) },
        ...found.crumbs.map(c => ({ name: c.name, url: absoluteUrl(base, path(publicSectionPath(locale, c.number, c.slug))) })), { name: found.name, url },
      ])]} />}
      <ReaderNavLayout label={t('tree')} nav={tree && <ReaderNavList tree={tree} locale={locale} hrefs={{ section: (number, slug) => publicSectionPath(locale, number, slug), article: (number, slug) => publicArticlePath(locale, number, slug) }} />}>
      <Breadcrumbs
        label={t('breadcrumbs.label')}
        items={[
          { label: home.name, href: home.path },
          ...found.crumbs.map((crumb) => ({ label: crumb.name, href: publicSectionPath(locale, crumb.number, crumb.slug) })),
          { label: found.name },
        ]}
      />
      {/* Описание раздела под заголовком (план IMP2, решение 10; находка P2-15): вводный текст вместо тонкой страницы.
          Вид по холсту (план U2, шаг U2-5б; метка Р1): значок в плитке, описание и число статей. */}
      <SectionHead
        title={<PageTitle className="wrap-anywhere">{found.name}</PageTitle>}
        description={found.description}
        count={empty ? undefined : t('count', { count: found.articles.length })}
        lang={found.titleLocale}
      />
      {empty && <EmptyState text={t('section.empty')} />}
      {found.children.length > 0 && (
        <section aria-labelledby="section-children" className="flex flex-col gap-3">
          <SectionLabel id="section-children">{t('section.children')}</SectionLabel>
          <SectionGrid items={found.children.map((card) => ({ href: publicSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
        </section>
      )}
      {found.articles.length > 0 && (
        <ArticleCard
          id="section-articles"
          title={t('section.articles')}
          items={found.articles.map((card) => ({
            href: publicArticlePath(locale, card.number, card.slug),
            title: card.title,
            summary: card.summary,
            ...(card.locale !== locale ? { lang: card.locale, note: t('article.fallback', { language: t(`languages.${card.locale}`) }) } : {}),
          }))}
        />
      )}
      </ReaderNavLayout>
    </>
  );
}
