import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { staffKbSection, staffKbSectionPath } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { SectionLabel } from '@/ui/components/typography';
import { ArticleCard } from '@/ui/reader/ArticleList';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { articleItems } from '../../_view/items';
import { KbReadPage } from '../../_view/KbReadPage';
import { NewArticle } from '../../_view/NewArticle';

export const generateMetadata = localizedTitle('agent.kb.read.title');

// Раздел базы для чтения (план HDK3, Б1): подразделы и статьи в порядке раздела. Прежний адрес ведёт на действующий.

export default async function KbReadSectionPage({ params }: { params: Promise<{ ref: string }> }) {
  const staff = await requireStaffActor();
  const locale = (await getLocale()) as Locale;
  const found = await staffKbSection(staff, { ref: (await params).ref, locale });
  if (!found) notFound();
  if (found.kind === 'moved') redirect(found.to);
  const t = await getTranslations('kbReader');
  // Путь переводит ссылки сам (Link добавляет язык), поэтому адрес звена без языка.
  const bare = (path: string) => path.slice(locale.length + 1);
  return (
    <KbReadPage
      staff={staff}
      title={found.name}
      crumbs={[
        { label: found.space.name, href: `/agent/kb/read/b/${found.space.code}` },
        ...found.crumbs.map((crumb) => ({ label: crumb.name, href: bare(staffKbSectionPath(locale, crumb.number, crumb.slug)) })),
        { label: found.name },
      ]}
      place={{ space: found.space.code, sections: [...found.crumbs.map((crumb) => crumb.number), found.number] }}
      action={found.canEdit ? <NewArticle space={found.space.code} sectionId={found.sectionId} /> : undefined}
    >
      {found.description && <p className="text-secondary-foreground wrap-anywhere" lang={found.titleLocale}>{found.description}</p>}
      {found.children.length > 0 && (
        <section aria-labelledby="kb-read-children" className="flex flex-col gap-3">
          <SectionLabel id="kb-read-children">{t('section.children')}</SectionLabel>
          <SectionGrid portal items={found.children.map((card) => ({ href: staffKbSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
        </section>
      )}
      {found.articles.length > 0 && (
        <ArticleCard id="kb-read-articles" title={t('section.articles')} items={articleItems(found.articles, locale, (code) => t('article.fallback', { language: t(`languages.${code}`) }))} />
      )}
    </KbReadPage>
  );
}
