import { firstParam } from '@/lib/search-params';
import { BOARD_QUERY_MAX, BOARD_TABS, type BoardTab } from '@/modules/hdi/api/constants';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BoardSearch = { tab?: string; module?: string; q?: string; cursor?: string };

export function boardFilters(search: BoardSearch) {
  const value = firstParam(search.tab);
  const tab: BoardTab = BOARD_TABS.find((t) => t === value) ?? 'popular';
  const valueId = firstParam(search.module);
  const moduleId = valueId && UUID.test(valueId) ? valueId : undefined;
  const q = (firstParam(search.q) ?? '').trim().slice(0, BOARD_QUERY_MAX);
  return { tab, moduleId, q };
}

// В карточке after занят комментариями. Возврат на доску собираем только из известных полей.
export function boardQuery({ tab, moduleId, q }: ReturnType<typeof boardFilters>, after?: number, detail = false) {
  const query = new URLSearchParams();
  if (tab !== 'popular') query.set('tab', tab);
  if (moduleId) query.set('module', moduleId);
  if (q) query.set('q', q);
  if (after && Number.isSafeInteger(after) && after > 0) query.set(detail ? 'cursor' : 'after', String(after));
  return query.size ? '?' + query : '';
}
