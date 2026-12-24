import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { staffKbReleases } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { ArticleCard } from '@/ui/reader/ArticleList';
import { KbReadPage } from '../_view/KbReadPage';

export const generateMetadata = localizedTitle('agent.kb.read.releases');

// Опубликованные релизы для чтения любым сотрудником, внутренние тоже (план HDK3, Б3). Черновики и правка остаются у
// product и admin на /agent/releases.

export default async function KbReadReleasesPage() {
  const staff = await requireStaffActor();
  const locale = (await getLocale()) as Locale;
  const r = await getTranslations('agent.kb.read');
  const t = await getTranslations('releaseReader');
  const d = await getDates();
  const items = await staffKbReleases(staff, { locale });
  return (
    <KbReadPage staff={staff} title={r('releases')} crumbs={[{ label: r('releases') }]}>
      {items.length === 0 ? (
        <Card><EmptyState text={t('empty')} /></Card>
      ) : (
        <ArticleCard
          id="kb-read-releases"
          title={r('versions')}
          items={items.map((item) => ({
            href: `/${locale}/agent/kb/read/releases/${item.version}`,
            title: item.title,
            summary: item.intro,
            note: `${item.version} · ${d.date(`${item.releasedAt}T12:00:00Z`)}`,
            ...(item.locale !== locale ? { lang: item.locale } : {}),
          }))}
        />
      )}
    </KbReadPage>
  );
}
