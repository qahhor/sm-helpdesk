import { localizedTitle } from '@/i18n/page-metadata';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { clientHelpSection, helpArticlePath, helpSectionPath } from '@/modules/hdk/api/reader';
import { requireClientActor } from '@/modules/hdu/api';
import { ArticleCard, SectionHead } from '@/ui/reader/ArticleList';
import { Breadcrumbs } from '@/ui/reader/Breadcrumbs';
import { ExportActions } from '@/ui/reader/ExportActions';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { EmptyState } from '@/ui/components/EmptyState';
import { sectionIsEmpty } from '@/ui/reader/section-empty';
import { PageTitle, SectionLabel } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('kbReader.section.articles', { index: false, follow: false });

// Раздел справки в кабинете /{язык}/help/s/{номер}-{slug} (веха K3, задача Б2). То же ядро чтения, что у открытой
// зоны: клиент видит публичные и клиентские статьи раздела. Прежний и пропущенный slug перенаправляются на действующий
// адрес кодом 307, как страница решения этапа 1. Раздел без статьи, видимой клиенту: "не найдено" (решение 0231).

export default async function HelpSectionPage({ params }: PageProps<'/[locale]/help/s/[ref]'>) {
  const client = await requireClientActor();
  const locale = (await getLocale()) as Locale;
  const found = await clientHelpSection(client, { ref: (await params).ref, locale });
  if (!found) notFound();
  if (found.kind === 'moved') redirect(found.to);
  const t = await getTranslations('kbReader');
  const empty = sectionIsEmpty(found);
  return (
    <>
      <Breadcrumbs
        label={t('breadcrumbs.label')}
        items={[
          { label: t('breadcrumbs.home'), href: `/${locale}/help` },
          ...found.crumbs.map((crumb) => ({ label: crumb.name, href: helpSectionPath(locale, crumb.number, crumb.slug) })),
          { label: found.name },
        ]}
      />
      {/* Вид по холсту (план U2, шаг U2-5б; метка Р1): значок в плитке и число статей, видимых клиенту. */}
      <SectionHead title={<PageTitle className="wrap-anywhere">{found.name}</PageTitle>} count={empty ? undefined : t('count', { count: found.articles.length })} />
      {empty && <EmptyState text={t('section.empty')} />}
      {!empty && <div id="export"><ExportActions target="section" number={found.number} locale={locale} /></div>}
      {found.children.length > 0 && (
        <section aria-labelledby="section-children" className="flex flex-col gap-3">
          <SectionLabel id="section-children">{t('section.children')}</SectionLabel>
          <SectionGrid items={found.children.map((card) => ({ href: helpSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
        </section>
      )}
      {found.articles.length > 0 && (
        <ArticleCard
          id="section-articles"
          title={t('section.articles')}
          items={found.articles.map((card) => ({
            href: helpArticlePath(locale, card.number, card.slug),
            title: card.title,
            summary: card.summary,
            ...(card.locale !== locale ? { lang: card.locale, note: t('article.fallback', { language: t(`languages.${card.locale}`) }) } : {}),
          }))}
        />
      )}
    </>
  );
}
