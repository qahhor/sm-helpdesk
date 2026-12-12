import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { SaveBarLabels } from './SaveBarState';

/** Подписи полосы сохранения на языке страницы (план U2, шаг U2-4а; решение 0384). */
export async function saveBarLabels(): Promise<SaveBarLabels> {
  const t = await getTranslations('common.saveBar');
  return { unsaved: t('unsaved'), undo: t('undo'), key: t('key') };
}
