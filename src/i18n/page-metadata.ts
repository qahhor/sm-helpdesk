import 'server-only';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

export function localizedTitle(key: string, robots?: Metadata['robots']) {
  return async (): Promise<Metadata> => {
    const t = await getTranslations();
    const title = `${t(key)} | ${t('common.appName')}`;
    return robots ? { title, robots } : { title };
  };
}
