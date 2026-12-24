import { filterFields, listQuery } from '@/lib/list-search';

export const SERVERS = '/agent/settings/servers';
export const VIEWS = ['all', 'active', 'passive', 'fail', 'never', 'ok'] as const;
export const TABS = ['login', 'widget', 'push', 'access'] as const;
export const serverTab = (value?: string) => TABS.find(tab => tab === value) ?? 'login';
export const pushState = (url: string, hasSecret: boolean) => !url ? 'off' : hasSecret ? 'configured' : 'missing';

export function filtersFrom(params: Record<string, unknown>) {
  return { find: listQuery(params), view: VIEWS.find(v => v === params.view) ?? 'all' };
}
export type Filters = ReturnType<typeof filtersFrom>;

export function filterSuffix(filters: Filters) {
  const query = new URLSearchParams();
  if (filters.find) query.set('find', filters.find);
  if (filters.view !== 'all') query.set('view', filters.view);
  return query.size ? '&' + query.toString() : '';
}

export function serverHref(filters: Filters, code?: string, tab?: typeof TABS[number]) {
  const query = (tab ? '&tab=' + tab : '') + filterSuffix(filters);
  return SERVERS + (code ? '/' + encodeURIComponent(code) : '') + (query ? '?' + query.slice(1) : '');
}

type Row = { name: string; code: string; baseUrl: string; state: string; lastCheck: { ok: boolean } | null };
export const resultOf = (row: Row) => !row.lastCheck ? 'never' : row.lastCheck.ok ? 'ok' : 'fail';

export function directory<T extends Row>(servers: T[], { find, view }: Filters) {
  const found = filterFields(servers, find, row => ({ text: [row.name], literal: [row.code, row.baseUrl] }));
  const counts = { all: found.length, active: 0, passive: 0, never: 0, ok: 0, fail: 0 };
  for (const row of found) {
    counts[row.state === 'active' ? 'active' : 'passive']++;
    counts[resultOf(row)]++;
  }
  return { counts, rows: found.filter(row => view === 'all' || row.state === view || resultOf(row) === view) };
}
