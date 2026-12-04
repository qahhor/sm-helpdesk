import { isLocale } from '@/i18n/locales';
import { publicMarkdown } from '@/modules/hdk/api/public';
import { getTranslations } from 'next-intl/server';

export async function GET(_request: Request, { params }: { params: Promise<{ locale: string; ref: string }> }) {
  const { locale, ref } = await params;
  if (!isLocale(locale)) return new Response(null, { status: 404 });
  const t = await getTranslations({ locale, namespace: 'kbReader' });
  return publicMarkdown(ref, locale, { machine: t('article.machine'), outdated: t('article.outdated'),
    original: language => t('article.original', { language: t(`languages.${language}`) }) });
}
