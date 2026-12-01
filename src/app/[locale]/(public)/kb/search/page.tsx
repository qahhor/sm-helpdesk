import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { searchResultsLabels } from '@/ui/kb/labels';
import { SearchResults } from '@/ui/kb/SearchResults';

// Поиск открытой справки /{язык}/kb/search?q= (веха K4, поток Д, задача 13; KB-07, KB-14, SK4; ТЗ 18.9, строки
// 4493-4516). Страница это оболочка без данных: запрос читает браузер из адреса, выдачу и ответ AI берёт из API с
// zone=site без кук. Сессию страница не читает, актора не берёт; одинакова для всех посетителей и в поиск не
// попадает (noindex). Строка поиска стоит в шапке справки (kb/layout.tsx). Ключ сайта проверки "не робот" публичный.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('kb.search.page');
  return { title: t('meta'), robots: { index: false, follow: true } };
}

export default async function KbSearchPage() {
  const locale = (await getLocale()) as Locale;
  return <SearchResults zone="site" locale={locale} labels={await searchResultsLabels()} botSiteKey={getEnv().TURNSTILE_SITE_KEY} />;
}
