import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { searchBoxLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { ReaderShell } from '@/ui/reader/ReaderShell';

// Открытая справка /{язык}/kb (веха K3, задача Б1): главная, раздел, статья. Страницы одинаковы для всех посетителей
// и лежат в кеше Cloudflare: сессию не читают, кук не получают, актора, кроме public, не берут (его строит только
// @/modules/hdk/api/public).
//
// Строка поиска (поток Д вехи K4): параметр search оболочки. Запросы подсказок и поиска идут с zone=site без кук.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('kbReader');
  return { title: t('meta.title') };
}

export default async function KbLayout({ children }: LayoutProps<'/[locale]/kb'>) {
  const locale = (await getLocale()) as Locale;
  return <ReaderShell search={<SearchBox zone="site" locale={locale} labels={await searchBoxLabels()} />}>{children}</ReaderShell>;
}
