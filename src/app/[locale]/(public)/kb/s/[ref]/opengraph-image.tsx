import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { publicSection } from '@/modules/hdk/api/public';
import { previewImage, previewNotFound } from '@/ui/share/preview-image';

// Картинка превью ссылки на раздел открытой справки (план KB1, решение 8): родитель и название раздела. Раздел
// читается тем же api, что страница (посетитель); раздел, не видимый посетителю, и прежний адрес: 404, как у страницы.
export const dynamic = 'force-dynamic';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ locale: string; ref: string }> }) {
  const { locale, ref } = await params;
  if (!isLocale(locale)) return previewNotFound();
  const found = await publicSection({ ref, locale });
  if (found?.kind !== 'section') return previewNotFound();
  const t = await getTranslations({ locale, namespace: 'kbReader' });
  return previewImage({ title: found.name, eyebrow: found.crumbs.at(-1)?.name ?? found.space.name, footer: t('meta.title') });
}
