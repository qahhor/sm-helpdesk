import { firstParam } from '@/lib/search-params';
import { KB_AUDIENCES } from '@/modules/hdk/api/constants';

export const states = ['all', 'draft', 'published'] as const;
export const kinds = ['new', 'improved', 'fixed'] as const;
export type Query = Record<string, string | string[] | undefined>;
export const deskPath = '/agent/releases';
export function readDesk(query: Query) {
  const value = (key: string) => firstParam(query[key])?.trim() ?? '';
  return {
    q: value('q').slice(0, 200),
    state: states.find(status => status === value('state')) ?? 'all',
    audience: KB_AUDIENCES.find(a => a === value('audience')),
    kind: kinds.find(k => k === value('kind')),
    moduleId: /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value('moduleId')) ? value('moduleId') : undefined,
    page: /^\d+$/.test(value('page')) ? Math.min(10000, Number(value('page'))) : 0,
  };
}
export type Desk = ReturnType<typeof readDesk>;
export function releaseParams(desk: Desk) {
  const params = new URLSearchParams();
  for (const field of ['q', 'state', 'audience', 'kind', 'moduleId', 'page'] as const) {
    const value = desk[field];
    if (value && !(field === 'state' && value === 'all')) params.set(field, String(value));
  }
  return params;
}
export function releaseHref(desk: Desk, extra: Partial<Record<'new' | 'edit' | 'saved' | 'fixed', string>> = {}) {
  const params = releaseParams(desk);
  for (const [key, value] of Object.entries(extra)) if (value) params.set(key, value);
  return deskPath + (params.size ? '?' + params : '');
}
