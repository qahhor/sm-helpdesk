import { firstParam } from '@/lib/search-params';

export const orgPath = '/agent/organizations';
export const states = ['all', 'active', 'passive'] as const;
export const categories = ['A', 'B', 'C', 'D', 'none'] as const;
export const people = ['with', 'empty', 'noAdmin'] as const;
export const sorts = ['name', 'reverse', 'members'] as const;
export const ticketWriters = new Set(['agent_l1', 'agent_l2', 'care', 'admin', 'sales']);

export function readOrgDesk(params: Record<string, string | string[] | undefined>) {
  const value = (field: string) => firstParam(params[field])?.trim() ?? '';
  const page = Number(value('page'));
  const server = value('server');
  return {
    q: value('q').slice(0, 101),
    state: states.find(k => k === value('state')) ?? 'all',
    category: categories.find(k => k === value('category')),
    people: people.find(k => k === value('people')),
    server: /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(server) ? server.toLowerCase() : undefined,
    sort: sorts.find(k => k === value('sort')) ?? 'name',
    page: Number.isInteger(page) && page >= 1 && page <= 10000 ? page : 1,
  };
}
export type OrgDesk = ReturnType<typeof readOrgDesk>;

export function orgListHref(desk: OrgDesk) {
  const params = new URLSearchParams();
  if (desk.q) params.set('q', desk.q);
  if (desk.state !== 'all') params.set('state', desk.state);
  if (desk.category) params.set('category', desk.category);
  if (desk.people) params.set('people', desk.people);
  if (desk.server) params.set('server', desk.server);
  if (desk.sort !== 'name') params.set('sort', desk.sort);
  if (desk.page > 1) params.set('page', String(desk.page));
  return orgPath + (params.size ? '?' + params : '');
}

// В карточку передаются только параметры отбора. Путь возврата всегда фиксирован.
export function orgListReturn(value?: string) {
  return orgListHref(readOrgDesk(Object.fromEntries(new URLSearchParams(value?.slice(0, 1600)))));
}

export function withOrgList(href: string, listHref: string) {
  const params = listHref.slice(orgPath.length + 1);
  return params ? href + (href.includes('?') ? '&' : '?') + new URLSearchParams({ list: params }) : href;
}
