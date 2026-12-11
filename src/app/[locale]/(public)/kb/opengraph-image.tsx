import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { previewImage, previewNotFound } from '@/ui/share/preview-image';

// Картинка превью ссылки на главную открытой справки (план KB1, решение 8): заголовок и подзаголовок главной, внизу
// название справки, как у статьи и раздела. Данных базы в ней нет. Страницы справки без своей картинки (поиск)
// получают её же.
export const dynamic = 'force-dynamic';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) return previewNotFound();
  const t = await getTranslations({ locale, namespace: 'kbReader' });
  return previewImage({ eyebrow: t('home.title'), title: t('home.lead'), footer: t('meta.title') });
}
