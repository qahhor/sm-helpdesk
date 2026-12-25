import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { KB_LEVELS } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { staffKbArticlePath, staffKbSearch } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { ArticleCard } from '@/ui/reader/ArticleList';
import { FilterChips } from '@/ui/components/FilterChips';
import { spaceName } from '../../spaces/names';
import { KbReadPage } from '../_view/KbReadPage';

export const generateMetadata = localizedTitle('agent.kb.read.search.title');

// Поиск сотрудника по тексту статей всех доступных баз (план HDK3, Б2). Выдачу собирает сервер; ссылка несёт номер
// строки журнала, чтобы открытая статья отметилась как найденный ответ.

export default async function KbReadSearchPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; space?: string | string[] }> }) {
  const staff = await requireStaffActor();
  const locale = (await getLocale()) as Locale;
  const { q: raw, space: rawSpace } = await searchParams;
  const spaces = await visibleSections(staff);
  const space = spaces.find((row) => row.code === rawSpace)?.code;
  const q = (typeof raw === 'string' ? raw : '').trim().slice(0, 200);
  const r = await getTranslations('agent.kb.read');
  const k = await getTranslations('agent.kb');
  const found = await staffKbSearch(staff, { q, locale, ...(space ? { space } : {}) });
  const nothing = found.status === 'found' && found.items.length === 0;
  const author = nothing && spaces.some((space) => space.level >= KB_LEVELS.author);
  const chips = [
    { key: '', label: r('search.allSpaces'), href: `/agent/kb/read/search?${new URLSearchParams({ q })}` },
    ...spaces.map((row) => ({ key: row.code, label: spaceName(row.names, locale, row.code), href: `/agent/kb/read/search?${new URLSearchParams({ q, space: row.code })}` })),
  ];
  const all = { href: '/agent/kb/read', label: r('search.all') };
  return (
    <KbReadPage staff={staff} title={r('search.title')} crumbs={[{ label: r('search.title') }]} q={q}>
      {found.status === 'found' && spaces.length > 1 && (found.items.length > 0 || space) && <FilterChips label={r('spaces')} items={chips} current={space ?? ''} />}
      {found.status === 'short' && <Card><EmptyState kind="no-results" text={r('search.short')} reset={all} /></Card>}
      {found.status === 'limited' && <Alert tone="info">{r('search.limited', { seconds: found.retryAfterSec })}</Alert>}
      {nothing && (
        <Card><EmptyState
            kind="no-results"
            title={r('search.empty.title', { query: q })}
            text={r('search.empty.text')}
            reset={all}
            action={author ? <Link href={`/agent/kb/new?${new URLSearchParams({ title: q })}`} className={buttonVariants({ variant: 'primary' })}>{r('create')}</Link> : undefined}
          /></Card>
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
