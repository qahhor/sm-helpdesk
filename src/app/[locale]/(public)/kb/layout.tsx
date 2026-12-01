import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { publicFeedPath } from '@/modules/hdk/api/public';
import { ReaderShell } from '@/ui/reader/ReaderShell';

// Открытая справка /{язык}/kb (веха K3, задача Б1): главная, раздел, статья. Страницы одинаковы для всех посетителей
// и лежат в кеше Cloudflare: сессию не читают, кук не получают, актора, кроме public, не берут (его строит только
// @/modules/hdk/api/public).
//
// Место строки поиска (поток Д вехи K4): параметр search оболочки. K4 передаёт сюда свой компонент:
// <ReaderShell search={<KbSearchBox />}>, оболочку не правит.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('kbReader');
  return { title: t('meta.title') };
}

// Ссылка на ленту RSS языка (задача Г2, KB-30): элементом <link> в разметке, React поднимает его в <head>. Через
// metadata.alternates её стёрли бы страницы, которые задают свой canonical (alternates заменяется целиком).
export default async function KbLayout({ children, params }: LayoutProps<'/[locale]/kb'>) {
  const { locale } = await params;
  const t = await getTranslations('kbReader');
  return (
    <ReaderShell>
      {isLocale(locale) ? <link rel="alternate" type="application/rss+xml" href={publicFeedPath(locale)} title={t('feed.title')} /> : null}
      {children}
    </ReaderShell>
  );
}
