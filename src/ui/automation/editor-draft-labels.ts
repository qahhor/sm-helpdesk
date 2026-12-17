import 'server-only';
import { getLocale, getTranslations } from 'next-intl/server';
import { DEFAULT_LOCALE, isLocale } from '@/i18n/locales';
import type { EditorDraftLabels } from '@/ui/components/editor-draft-notice';

// Подписи предложения вернуть несохранённую правку (HDW1, У3): одни для редакторов правила, макроса и адреса вебхука.
export async function editorDraftLabels(): Promise<EditorDraftLabels> {
  const t = await getTranslations('agent.settings.editorDraft');
  const locale = await getLocale();
  return { text: t('text', { time: '{time}' }), restore: t('restore'), discard: t('discard'), locale: isLocale(locale) ? locale : DEFAULT_LOCALE };
}
