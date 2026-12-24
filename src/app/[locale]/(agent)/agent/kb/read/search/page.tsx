import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { staffKbArticlePath, staffKbSearch } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { ArticleCard } from '@/ui/reader/ArticleList';
import { KbReadPage } from '../_view/KbReadPage';

export const generateMetadata = localizedTitle('agent.kb.read.search.title');

// Поиск сотрудника по тексту статей всех доступных баз (план HDK3, Б2). Выдачу собирает сервер; ссылка несёт номер
// строки журнала, чтобы открытая статья отметилась как найденный ответ.

export default async function KbReadSearchPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const staff = await requireStaffActor();
  const locale = (await getLocale()) as Locale;
  const raw = (await searchParams).q;
  const q = (typeof raw === 'string' ? raw : '').trim().slice(0, 200);
  const r = await getTranslations('agent.kb.read');
  const k = await getTranslations('agent.kb');
  const found = await staffKbSearch(staff, { q, locale });
  return (
    <KbReadPage staff={staff} title={r('search.title')} crumbs={[{ label: r('search.title') }]} q={q}>
      {found.status === 'short' && <Card><EmptyState text={r('search.short')} /></Card>}
      {found.status === 'limited' && <Alert tone="info">{r('search.limited', { seconds: found.retryAfterSec })}</Alert>}
      {found.status === 'found' && found.items.length === 0 && (
        <Card><EmptyState kind="no-results" title={r('search.empty.title', { query: q })} text={r('search.empty.text')} /></Card>
      )}
      {found.status === 'found' && found.items.length > 0 && (
        <ArticleCard
          id="kb-read-found"
          testId="kb-read-found"
          title={r('search.count', { count: found.items.length })}
          items={found.items.map((item) => ({
            href: `${staffKbArticlePath(locale, item.number, item.slug)}${found.logId ? `?from=${found.logId}` : ''}`,
            title: item.title,
            summary: item.summary,
            note: [item.section, k(`spaces.audiences.${item.audience}`)].filter(Boolean).join(' · '),
            ...(item.locale !== locale ? { lang: item.locale } : {}),
          }))}
        />
      )}
    </KbReadPage>
  );
}
