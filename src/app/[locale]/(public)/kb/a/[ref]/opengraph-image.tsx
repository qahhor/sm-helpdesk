import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { publicArticlePage } from '@/modules/hdk/api/public';
import { previewImage, previewNotFound } from '@/ui/share/preview-image';

// Картинка превью ссылки на статью открытой справки (план KB1, решение 8): раздел и заголовок показанной копии.
// Статья читается тем же api, что страница (посетитель, только опубликованная открытая копия). Закрытая, архивная,
// неизвестная статья и прежний адрес: 404, как у страницы. Кеш Cloudflare по правилам страниц справки (src/security/csp.ts).
export const dynamic = 'force-dynamic';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ locale: string; ref: string }> }) {
  const { locale, ref } = await params;
  if (!isLocale(locale)) return previewNotFound();
  const found = await publicArticlePage({ ref, locale });
  if (found?.kind !== 'article') return previewNotFound();
  const t = await getTranslations({ locale, namespace: 'kbReader' });
  return previewImage({ title: found.title, eyebrow: found.crumbs.at(-1)?.name ?? found.space.name, footer: t('meta.title') });
}
