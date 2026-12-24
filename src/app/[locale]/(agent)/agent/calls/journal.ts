import type { CallFilter } from '@/modules/hdh/api/calls';

export const filters: CallFilter[] = ['all', 'missed', 'unbound', 'mine', 'callback'];
export type CallLocation = { filter: CallFilter; page: number; days: 1 | 7 | 30; direction: 'in' | 'out' | 'all'; q: string };
export type Params = Record<string, string | string[] | undefined>;
export const searchPattern = '(?:[Ss][Uu][Pp]-|#)?[0-9]{1,10}';

export function ticketInput(text: string) {
  const value = text.trim().replace(/^(?:SUP-|#)/i, '');
  return /^\d{1,10}$/.test(value) && Number(value) > 0 && Number(value) <= 2_147_483_647 ? Number(value) : null;
}

export function callLocation(params: Params): CallLocation {
  const q = typeof params.q === 'string' ? params.q.trim().toUpperCase() : '';
  const page = typeof params.page === 'string' ? Number(params.page) : 1;
  return {
    filter: filters.find((item) => item === params.filter) ?? 'all',
    page: Number.isInteger(page) && page > 0 && page <= 100 ? page : 1,
    days: params.days === '7' ? 7 : params.days === '1' ? 1 : 30,
    direction: params.direction === 'in' || params.direction === 'out' ? params.direction : 'all',
    q: /^(?:SUP-|#)?\d{1,10}$/.test(q) ? q : '',
  };
}

export function callHref(location: CallLocation, patch: Partial<CallLocation> = {}) {
  const { filter, q, direction, days, page } = { ...location, ...patch };
  const query = new URLSearchParams();
  if (filter !== 'all') query.set('filter', filter);
  if (q) query.set('q', q);
  if (direction !== 'all') query.set('direction', direction);
  if (days !== 30) query.set('days', String(days));
  if (page > 1) query.set('page', String(page));
  return '/agent/calls' + (query.size ? '?' + query : '');
}

export const callDuration = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
