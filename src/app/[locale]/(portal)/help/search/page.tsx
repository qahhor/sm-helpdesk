import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import type { Locale } from '@/i18n/locales';
import { requireClientActor } from '@/modules/hdu/api';
import { searchBoxLabels, searchResultsLabels } from '@/ui/kb/labels';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { PortalSearchBox } from '../_reader/HelpJourney';
import { HelpColumns, HelpLinks } from '../_reader/HelpPanels';
import { Card } from '@/ui/components/card';
import { SearchResults } from '@/ui/kb/SearchResults';

export const generateMetadata = localizedTitle('kb.search.page.meta', { index: false, follow: false });

// Поиск справки в кабинете /{язык}/help/search?q= (веха K4, поток Д, задача 13; KB-07, KB-14). Только после входа:
// выдача и ответ AI приходят из API с zone=portal по сессии клиента (статьи "Для всех" и "Для клиентов"). Страница
// кабинета в поиск не попадает.

export default async function HelpSearchPage() {
  await requireClientActor();
  const locale = (await getLocale()) as Locale;
  const th = await getTranslations('client.help');
  const search = await searchBoxLabels();
  return (
    <HelpColumns aside={<HelpLinks />}>
      <Card className="flex flex-col gap-2 px-4 pt-2 pb-4">
        <Link href="/help" className="inline-flex min-h-target items-center gap-2 self-start rounded-control text-sm font-semibold text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft aria-hidden className="size-4" />
          {th('all')}
        </Link>
        <PortalSearchBox labels={{ ...search, placeholder: th('placeholder') }} hero />
      </Card>
      <SearchResults zone="portal" locale={locale} timeZone={(await getClientDates()).timeZone} labels={await searchResultsLabels()} />
    </HelpColumns>
  );
}
