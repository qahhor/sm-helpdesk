import { filterList, listQuery } from '@/lib/list-search';
import type { AccountRow } from '@/modules/hdh/api/accounts';

export const CHANNELS = '/agent/settings/channels';
export const VIEWS = ['all', 'active', 'disabled', 'review'] as const;
export const KIND_TAB = { telegram_bot: 'telegram', whatsapp_number: 'whatsapp', pbx: 'telephony', webchat_site: 'site', test: null } as const satisfies Record<AccountRow['kind'], string | null>;

export function channelFilters(input: Record<string, unknown>) {
  return {
    find: listQuery(input),
    kind: Object.keys(KIND_TAB).find(key => key === input.kind) ?? '',
    state: VIEWS.find(key => key === input.state) ?? 'all',
  };
}

export type ChannelFilters = ReturnType<typeof channelFilters>;
export function channelQuery(filters: ChannelFilters) {
  const query = new URLSearchParams();
  if (filters.find) query.set('find', filters.find);
  if (filters.kind) query.set('kind', filters.kind);
  if (filters.state !== 'all') query.set('state', filters.state);
  return query.toString();
}

export function channelHref(filters: ChannelFilters) {
  const query = channelQuery(filters);
  return query ? CHANNELS + '?' + query : CHANNELS;
}

export function needsReview({ status, check }: Pick<AccountRow, 'status' | 'check'>) {
  if (status !== 'active' || !check) return false;
  if (check.kind === 'telegram') return check.privacyOff || !check.checkedOn;
  return check.kind === 'templates' && check.approved === 0;
}

export function channelDirectory<T extends Pick<AccountRow, 'status' | 'kind' | 'check'>>(accounts: T[], filters: ChannelFilters, terms: (row: T) => string[]) {
  const found = filterList(accounts, filters.find, terms).filter(row => !filters.kind || row.kind === filters.kind);
  const active = found.filter(row => row.status === 'active').length;
  const counts = { all: found.length, active, disabled: found.length - active, review: found.filter(needsReview).length };
  const rows = found.filter(row => filters.state === 'all' || (filters.state === 'review' ? needsReview(row) : row.status === filters.state));
  return { rows, counts };
}
