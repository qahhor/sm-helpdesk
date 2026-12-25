import { getTranslations } from 'next-intl/server';
import { CODE_LANGUAGES, type CodeLanguage } from '@/modules/hdk/api/doc-rules';
import type { DocCodeLabels } from './DocView';
import { highlightCode } from './highlight';

/** Подписи блока кода для DocView (DOC1-1, решение 0490): кнопка "Скопировать" и названия языков из messages (docCode). */
export async function docCodeLabels(): Promise<DocCodeLabels> {
  const t = await getTranslations('docCode');
  return {
    copy: t('copy'),
    copied: t('copied'),
    languages: Object.fromEntries(CODE_LANGUAGES.map((language) => [language, t(`languages.${language}`)])) as Record<CodeLanguage, string>,
    highlight: highlightCode,
  };
}
