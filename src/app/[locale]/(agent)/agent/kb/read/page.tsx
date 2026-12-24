import { BookOpen } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { staffKbArticlePath, staffKbHome, staffKbSpacePath } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { SectionLabel } from '@/ui/components/typography';
import { ArticleCard } from '@/ui/reader/ArticleList';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { KbReadPage } from './_view/KbReadPage';

export const generateMetadata = localizedTitle('agent.kb.read.title');

// Первый экран базы знаний сотрудника (план HDK3, Б4): доступные базы и недавно изменённые статьи. Правка, задачи и
// настройки остаются на прежних экранах, ссылка на них стоит под деревом у того, кто может править.

export default async function KbReadHomePage() {
  const staff = await requireStaffActor();
  const locale = (await getLocale()) as Locale;
  const r = await getTranslations('agent.kb.read');
  const reader = await getTranslations('kbReader');
  const { spaces, recent } = await staffKbHome(staff, { locale });
  return (
    <KbReadPage staff={staff} title={r('title')}>
      {spaces.length === 0 ? (
        <Card><EmptyState title={r('empty.title')} text={r('empty.text')} /></Card>
      ) : (
        <>
          <section aria-labelledby="kb-read-spaces" className="flex flex-col gap-3">
            <SectionLabel id="kb-read-spaces">{r('spaces')}</SectionLabel>
            <ul className="grid grid-cols-1 gap-3 tablet:grid-cols-2 wide:grid-cols-3">
              {spaces.map((space) => (
                <li key={space.code} className="min-w-0">
                  <Card asChild className="flex h-full gap-3 p-4 outline-none hover:shadow-primary-ring focus-visible:ring-2 focus-visible:ring-ring">
                    <ReaderLink href={staffKbSpacePath(locale, space.code)}>
                      <span aria-hidden className="inline-flex size-row-icon shrink-0 items-center justify-center rounded-control bg-card-soft text-primary"><BookOpen className="size-4" /></span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="font-semibold text-link wrap-anywhere">{space.name}</span>
                        {space.description && <span className="text-sm text-muted-foreground wrap-anywhere">{space.description}</span>}
                        <span className="text-xs text-muted-foreground">{reader('count', { count: space.articleCount })}</span>
                      </span>
                    </ReaderLink>
                  </Card>
                </li>
              ))}
            </ul>
          </section>
          {recent.length > 0 && (
            <ArticleCard
              id="kb-read-recent"
              title={r('recent')}
              items={recent.map((card) => ({ href: staffKbArticlePath(locale, card.number, card.slug), title: card.title, summary: card.summary, ...(card.locale !== locale ? { lang: card.locale } : {}) }))}
            />
          )}
        </>
      )}
    </KbReadPage>
  );
}
