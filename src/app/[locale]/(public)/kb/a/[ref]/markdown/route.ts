import { isLocale } from '@/i18n/locales';
import { publicMarkdown } from '@/modules/hdk/api/public';

export async function GET(_request: Request, { params }: { params: Promise<{ locale: string; ref: string }> }) {
  const { locale, ref } = await params;
  return isLocale(locale) ? publicMarkdown(ref, locale) : new Response(null, { status: 404 });
}
