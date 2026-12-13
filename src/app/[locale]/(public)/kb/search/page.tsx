import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { publicSearchPage } from '@/modules/hdk/api/public';
import { searchResultsLabels } from '@/ui/kb/labels';
import { readSearchPayload } from '@/ui/kb/search-client';
import { SearchResults } from '@/ui/kb/SearchResults';

// Поиск открытой справки /{язык}/kb/search?q= (веха K4, поток Д, задача 13; KB-07, KB-14, SK4; ТЗ 18.9, строки
// 4493-4516). Выдачу статей рисует сервер в первом ответе (решение 0470, вместо решения 0238 п. 4): тем же путём, что
// GET /api/kb/search с zone=site, с пределом частоты по адресу посетителя и строкой журнала. Ответ AI браузер
// спрашивает сам, как раньше. Сессию страница не читает, актора не берёт: только функции открытой справки. В поиск
// не попадает (noindex). Строка поиска стоит в шапке справки (kb/layout.tsx). Ключ сайта проверки "не робот" публичный.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('kb.search.page');
  return { title: t('meta'), robots: { index: false, follow: true } };
}

const one = (value: string | string[] | undefined): string | undefined => (typeof value === 'string' ? value : undefined);

export default async function KbSearchPage({ searchParams }: PageProps<'/[locale]/kb/search'>) {
  const locale = (await getLocale()) as Locale;
  const params = await searchParams;
  const q = (one(params.q) ?? '').trim();
  const site = one(params.site);
  const found = q ? await publicSearchPage({ q, locale, ...(site ? { site } : {}) }) : null;
  const known = found ? readSearchPayload(found) : null;
  return (
    <SearchResults
      zone="site"
      locale={locale}
      labels={await searchResultsLabels()}
      botSiteKey={getEnv().TURNSTILE_SITE_KEY}
      {...(known ? { initial: { q, results: known } } : {})}
    />
  );
}
