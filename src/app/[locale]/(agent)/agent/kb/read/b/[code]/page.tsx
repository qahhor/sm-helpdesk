import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { staffKbSectionPath, staffKbSpace } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { SectionLabel } from '@/ui/components/typography';
import { ArticleCard } from '@/ui/reader/ArticleList';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { articleItems } from '../../_view/items';
import { KbReadPage } from '../../_view/KbReadPage';
import { NewArticle } from '../../_view/NewArticle';

export const generateMetadata = localizedTitle('agent.kb.read.title');

// База для чтения (план HDK3, Б1): разделы верхнего уровня и статьи без раздела. База, в которой у сотрудника нет
// уровня, и несуществующая неотличимы: "не найдено".

export default async function KbReadSpacePage({ params }: { params: Promise<{ code: string }> }) {
  const staff = await requireStaffActor();
  const locale = (await getLocale()) as Locale;
  const space = await staffKbSpace(staff, { code: (await params).code, locale });
  if (!space) notFound();
  const r = await getTranslations('agent.kb.read');
  const t = await getTranslations('kbReader');
  return (
    <KbReadPage staff={staff} title={space.name} crumbs={[{ label: space.name }]} place={{ space: space.code }} action={space.canEdit ? <NewArticle space={space.code} /> : undefined}>
      {space.description && <p className="text-secondary-foreground wrap-anywhere">{space.description}</p>}
      {space.articleCount === 0 && <Card><EmptyState title={r('emptySpace.title')} text={r('emptySpace.text')} /></Card>}
      {space.sections.length > 0 && (
        <section aria-labelledby="kb-read-sections" className="flex flex-col gap-3">
          <SectionLabel id="kb-read-sections">{t('home.sections')}</SectionLabel>
          <SectionGrid portal items={space.sections.map((card) => ({ href: staffKbSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
        </section>
      )}
      {space.articles.length > 0 && (
        <ArticleCard id="kb-read-loose" title={r('loose')} items={articleItems(space.articles, locale, (code) => t('article.fallback', { language: t(`languages.${code}`) }))} />
      )}
    </KbReadPage>
  );
}
