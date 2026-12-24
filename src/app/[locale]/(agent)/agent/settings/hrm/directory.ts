import { dayNumber } from '@/i18n/format';
import { TIME_ZONE } from '@/i18n/locales';
import { filterFields, listQuery } from '@/lib/list-search';
import { firstParam } from '@/lib/search-params';
import type { HrmStaffRow } from '@/modules/hdu/api';

export const HRM_PATH = '/agent/settings/hrm';
export const tabs = ['people', 'week', 'kpi'] as const;
export const filters = ['all', 'free', 'linked'] as const;
export type Criteria = { tab: typeof tabs[number]; filter: typeof filters[number]; week: number; find: string };

export function criteria(query: Record<string, string | string[] | undefined>): Criteria {
  const tab = tabs.find((v) => v === firstParam(query.tab)) ?? 'people';
  const filter = filters.find((v) => v === firstParam(query.filter)) ?? 'all';
  const week = Number(firstParam(query.week));
  return { tab, filter, find: listQuery(query), week: Number.isInteger(week) && week >= -56 && week <= 5 ? week : 0 };
}

export function fields(c: Criteria) {
  const values: Record<string, string> = {};
  if (c.tab !== 'people') values.tab = c.tab;
  if (c.tab === 'people' && c.filter !== 'all') values.filter = c.filter;
  if (c.tab === 'week' && c.week) values.week = String(c.week);
  if (c.find) values.find = c.find;
  return values;
}

export function hrmHref(c: Criteria) {
  const query = new URLSearchParams(fields(c)).toString();
  return HRM_PATH + (query ? '?' + query : '');
}

export function directory(rows: HrmStaffRow[], c: Criteria, role: (key: string) => string) {
  const hits = filterFields(rows, c.find, (r) => ({
    name: [r.name], text: [role(r.role)], literal: [r.email, r.employeeId === null ? null : String(r.employeeId)],
  }));
  const linked = hits.filter((r) => r.employeeId !== null);
  const counts = { all: hits.length, linked: linked.length, free: hits.length - linked.length };
  const visible = c.tab !== 'people' || c.filter === 'linked' ? linked : c.filter === 'free' ? hits.filter((r) => r.employeeId === null) : hits;
  return { visible, counts };
}

export function weekOf(now: Date, offset: number) {
  const today = dayNumber(now, TIME_ZONE);
  const first = today - (today + 3) % 7 + offset * 7;
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date((first + i) * 86400000);
    return { date, day: date.toISOString().slice(0, 10), today: first + i === today };
  });
}
