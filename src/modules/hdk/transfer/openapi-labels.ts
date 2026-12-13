import { createTranslator } from 'next-intl';
import type { Locale } from '@/i18n/locales';
import en from '../../../../messages/en.json';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import type { OpenApiLabels } from './openapi';

// Подписи черновиков API-справочника (DOC1-3, решение 0490) на языке импорта: messages, пространство
// agent.kb.imports.openapi. Импорт идёт вне запроса страницы, поэтому переводы берутся напрямую, как system-text.ts.

const MESSAGES = { ru, uz, en } as const;

export function openApiLabels(locale: Locale): OpenApiLabels {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'agent.kb.imports.openapi' });
  return {
    overview: t('overview'), version: t('version'), servers: t('servers'), auth: t('auth'), other: t('other'), deprecated: t('deprecated'),
    parameters: t('parameters'), request: t('request'), responses: t('responses'), name: t('name'), place: t('place'), type: t('type'),
    required: t('required'), description: t('description'), code: t('code'), yes: t('yes'), no: t('no'),
    places: { path: t('places.path'), query: t('places.query'), header: t('places.header'), cookie: t('places.cookie') },
  };
}
