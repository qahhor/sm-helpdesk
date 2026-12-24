import { firstParam } from '@/lib/search-params';
import { orgListReturn, orgPath } from '../../../desk';

type Query = Record<string, string | string[] | undefined>;
export const callFilters = ['all', 'missed', 'in', 'out', 'linked'] as const;
type Filter = typeof callFilters[number];

export function callFilter(call: { status: string; direction: string; ticketNumber: number | null }, filter: Filter) {
  if (filter === 'linked') return call.ticketNumber !== null;
  if (filter === 'missed') return call.status === 'missed';
  return filter === 'all' || call.direction === filter;
}

// Идентификатор только из проверенной пары организация + участник, даже после сброса фильтров.
export function memberHistory(person: string, query: Query) {
  const filters: Record<string, string> = { person };
  for (const field of ['before', 'kind', 'owner', 'channel', 'outcome', 'from', 'to']) {
    const value = firstParam(query[field]);
    if (value) filters[field] = value;
  }
  return filters;
}

export function memberNav(orgId: string, userId: string, query: Query) {
  const root = orgPath + '/' + orgId;
  const path = root + '/members/' + userId;
  const listHref = orgListReturn(firstParam(query.list));
  const list = listHref.slice(orgPath.length + 1);
  const back: Record<string, string> = {};
  const mq = firstParam(query.mq)?.trim().slice(0, 100);
  const after = firstParam(query.after)?.slice(0, 1000);
  if (mq) back.mq = mq;
  if (after) back.after = after;
  if (list) back.list = list;
  return {
    root, path, list, listHref, back,
    people: root + '?' + new URLSearchParams({ tab: 'people', ...back }),
    href(tab: 'tickets' | 'calls' | 'history', filter?: Filter) {
      const params = new URLSearchParams({ ...(tab === 'tickets' ? {} : { tab }), ...back });
      if (tab === 'calls' && filter && filter !== 'all') params.set('filter', filter);
      return path + (params.size ? '?' + params : '');
    },
  };
}
export type MemberNav = ReturnType<typeof memberNav>;
