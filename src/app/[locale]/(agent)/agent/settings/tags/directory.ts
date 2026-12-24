import { filterList, listQuery } from '@/lib/list-search';
import type { TagColor } from '@/modules/hdr/api';

export const TAGS_PATH = '/agent/settings/tags';
export const USAGE = ['all', 'used', 'free'] as const;
export type Filters = {
  find: string;
  color: TagColor | '';
  usage: (typeof USAGE)[number];
  sort: 'name' | 'popular';
};

export function readFilters(input: Record<string, unknown>, palette: readonly TagColor[]): Filters {
  return {
    find: listQuery(input),
    color: palette.find(value => value === input.color) ?? '',
    usage: USAGE.find(value => value === input.usage) ?? 'all',
    sort: input.sort === 'popular' ? 'popular' : 'name',
  };
}

export function queryFor(filters: Filters, extra?: Record<string, string>) {
  const params = new URLSearchParams();
  if (filters.find) params.set('find', filters.find);
  if (filters.color) params.set('color', filters.color);
  if (filters.usage !== 'all') params.set('usage', filters.usage);
  if (filters.sort !== 'name') params.set('sort', filters.sort);
  for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value);
  return params.size ? '?' + params : '';
}

type TagRow = { tagId: string; name: string; color: TagColor };

export function tagDirectory(tags: TagRow[], usage: ReadonlyMap<string, number>, filters: Filters) {
  const matched = filterList(tags, filters.find, row => [row.name])
    .filter(row => !filters.color || filters.color === row.color)
    .map(row => ({ ...row, count: usage.get(row.tagId) ?? 0 }));
  const used = matched.filter(row => row.count > 0).length;
  const rows = matched.filter(row => filters.usage === 'all' || (filters.usage === 'used' ? row.count > 0 : row.count === 0));
  if (filters.sort === 'popular') rows.sort((a, b) => b.count - a.count);
  return { rows, counts: { all: matched.length, used, free: matched.length - used } };
}
