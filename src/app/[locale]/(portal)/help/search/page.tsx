import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import type { Locale } from '@/i18n/locales';
import { requireClientActor } from '@/modules/hdu/api';
import { searchBoxLabels, searchResultsLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { SearchResults } from '@/ui/kb/SearchResults';

export const generateMetadata = localizedTitle('kb.search.page.meta', { index: false, follow: false });

// Поиск справки в кабинете /{язык}/help/search?q= (веха K4, поток Д, задача 13; KB-07, KB-14). Только после входа:
// выдача и ответ AI приходят из API с zone=portal по сессии клиента (статьи "Для всех" и "Для клиентов"). Страница
// кабинета в поиск не попадает.

export default async function HelpSearchPage() {
  await requireClientActor();
  const locale = (await getLocale()) as Locale;
  return (
    <>
      <SearchBox zone="portal" locale={locale} labels={await searchBoxLabels()} />
      <SearchResults zone="portal" locale={locale} timeZone={(await getClientDates()).timeZone} labels={await searchResultsLabels()} />
    </>
  );
}
