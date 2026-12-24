import {z} from 'zod';
import {listQuery} from '@/lib/list-search';
import {firstParam} from '@/lib/search-params';
import {REPORT_KINDS} from '@/modules/hda/api/constants';

export type DigestSearch = Record<string, string | string[] | undefined>;
export const windows = ['1','7','30','90'] as const;
const status = z.enum(['reviewed','unverified']);
const kind = z.enum(REPORT_KINDS);
const days = z.enum(windows);

export function digestFilters(search: DigestSearch) {
  return {
    find: listQuery(search),
    kind: kind.safeParse(firstParam(search.kind)).data,
    days: days.safeParse(firstParam(search.days)).data,
    status: status.safeParse(firstParam(search.status)).data,
    after: z.uuid().safeParse(firstParam(search.after)).data,
  };
}

type Filters = ReturnType<typeof digestFilters>;

export function digestQuery(filters: Filters) {
  const params = new URLSearchParams();
  for (const [key,value] of Object.entries(filters)) if (value) params.set(key, value);
  return params;
}

export function digestHref(filters: Filters, id?: string) {
  const query = digestQuery(filters);
  return '/agent/digests' + (id ? '/' + encodeURIComponent(id) : '') + (query.size ? '?' + query : '');
}

export function reviewRate({unverified, reviewed}: {unverified: number; reviewed: number}) {
  return reviewed + unverified ? reviewed * 100 / (reviewed + unverified) : null;
}
