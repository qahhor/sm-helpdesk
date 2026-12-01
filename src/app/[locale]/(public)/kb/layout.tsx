import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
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

export default function KbLayout({ children }: LayoutProps<'/[locale]/kb'>) {
  return <ReaderShell>{children}</ReaderShell>;
}
