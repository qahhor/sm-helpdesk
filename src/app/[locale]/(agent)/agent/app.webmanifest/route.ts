import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { staffAppManifest } from '@/ui/brand/app-manifest';

// Манифест приложения рабочего места (план CMP1-2, решение 0351). Данных нет: имя, адреса и значки, одинаковые для
// всех, поэтому сессия не читается. Ссылку на манифест ставит раскладка рабочего места.
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: 'common' });
  return new Response(JSON.stringify(staffAppManifest(locale, t('appName'))), {
    headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
}
