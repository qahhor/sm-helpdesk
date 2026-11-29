import 'server-only';
import { getTranslations } from 'next-intl/server';
import { BULK_MAX } from '@/modules/hdk/api/constants';
import type { BulkBarLabels } from './BulkBar';

// Подписи панели массовых действий (веха K2, задача 8; решение 0215) из agent.kb.bulk: шаблоны с подстановками
// передаются клиентскому компоненту строками, функции через границу сервера и клиента не передаются.
export async function bulkBarLabels(): Promise<BulkBarLabels> {
  const b = await getTranslations('agent.kb.bulk');
  return {
    title: b('title'),
    selected: b.raw('selected') as string,
    action: b('action'),
    actions: { move: b('actions.move'), owner: b('actions.owner'), tag: b('actions.tag'), verify: b('actions.verify') },
    verifyHint: b('verifyHint'),
    space: b('space'),
    section: b('section'),
    noSection: b('noSection'),
    owner: b('owner'),
    chooseOwner: b('chooseOwner'),
    tag: b('tag'),
    chooseTag: b('chooseTag'),
    apply: b('apply'),
    max: b('max', { max: BULK_MAX }),
    result: b.raw('result') as string,
    refusedTitle: b('refusedTitle'),
    refusedItem: b.raw('refusedItem') as string,
    reasons: { not_found: b('reasons.not_found'), forbidden: b('reasons.forbidden'), conflict: b('reasons.conflict'), owner_level: b('reasons.owner_level') },
    errors: { invalid_input: b('errors.invalid_input', { max: BULK_MAX }), not_found: b('errors.not_found'), forbidden: b('errors.forbidden') },
  };
}
