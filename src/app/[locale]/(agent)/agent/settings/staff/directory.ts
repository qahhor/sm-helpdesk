import { filterFields, listQuery } from '@/lib/list-search';
import type { StaffInvitationRow, StaffRow } from '@/modules/hdu/api';

export const STAFF_HOME = '/agent/settings/staff';
export const scopes = ['all', 'active', 'passive', 'pending'] as const;
export const flags = ['lead', 'away', 'on', 'off'] as const;
type Params = Record<string, string | string[] | undefined>;

export function directoryParams(query: Params, roles: readonly string[]) {
  const scope = scopes.find((value) => value === query.scope) ?? 'all';
  return {
    find: listQuery(query),
    byRole: roles.find((value) => value === query.byRole) ?? '',
    scope,
    flag: scope === 'pending' ? '' : flags.find((value) => value === query.flag) ?? '',
  } as const;
}

export type Filters = ReturnType<typeof directoryParams>;

export function directoryFields({ find, byRole, scope, flag }: Filters): Record<string, string> {
  return {
    ...(find && { find }),
    ...(byRole && { byRole }),
    ...(scope !== 'all' && { scope }),
    ...(flag && scope !== 'pending' && { flag }),
  };
}

export function staffHref(filters: Filters, extra: Record<string, string> = {}) {
  const query = new URLSearchParams({ ...directoryFields(filters), ...extra });
  return query.size ? STAFF_HOME + '?' + query.toString() : STAFF_HOME;
}

export function directory(
  rows: StaffRow[], invitations: StaffInvitationRow[], away: ReadonlyMap<string, string>,
  { find, scope, byRole, flag }: Filters, roles: Record<string, string>, lead: string,
) {
  const matches = filterFields(rows, find, (row) => ({
    name: [row.name], text: [roles[row.role] ?? row.role, row.isLead ? lead : null], literal: [row.email],
  })).filter((row) => {
    if (byRole && row.role !== byRole) return false;
    switch (flag) {
      case 'lead': return row.isLead;
      case 'away': return away.has(row.userId);
      case 'on': return row.hasSecondFactor;
      case 'off': return !row.hasSecondFactor;
      default: return true;
    }
  });
  const pending = flag ? [] : filterFields(invitations, find, (row) => ({
    text: [roles[row.role]], literal: [row.email],
  })).filter((row) => !byRole || row.role === byRole);
  const active = matches.filter((row) => row.state === 'active').length;
  const counts = { all: matches.length + pending.length, active, passive: matches.length - active, pending: pending.length };
  return {
    counts,
    people: scope === 'pending' ? [] : scope === 'all' ? matches : matches.filter((row) => row.state === scope),
    invites: scope === 'all' || scope === 'pending' ? pending : [],
  };
}
