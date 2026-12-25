import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale } from '@/i18n/locales';
import { publicFeedPath, publicHost } from '@/modules/hdk/api/public';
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

// Ссылка на ленту RSS языка (задача Г2, KB-30): элементом <link> в разметке, React поднимает его в <head>. Через
// metadata.alternates её стёрли бы страницы, которые задают свой canonical (alternates заменяется целиком).
export default async function KbLayout({ children }: LayoutProps<'/[locale]/kb'>) {
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('kbReader');
  const { site } = await publicHost();
  return (
    <ReaderShell search={<SearchBox zone="site" locale={locale} labels={await searchBoxLabels()} {...(site ? { site: site.code } : {})} />}>
      {isLocale(locale) ? <link rel="alternate" type="application/rss+xml" href={publicFeedPath(locale)} title={t('feed.title')} /> : null}
      {children}
    </ReaderShell>
  );
}
