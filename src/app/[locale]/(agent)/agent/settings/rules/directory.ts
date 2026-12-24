import { filterFields, listQuery } from '@/lib/list-search';

export const BASE = '/agent/settings/rules';
export const STATES = ['all', 'enabled', 'disabled', 'attention'] as const;

export function ruleFilters(input: Record<string, unknown>, events: readonly string[]) {
  return {
    find: listQuery(input),
    event: events.find(event => event === input.event) ?? '',
    state: STATES.find(state => state === input.state) ?? 'all',
  };
}
type Filters = ReturnType<typeof ruleFilters>;

export function ruleQuery(filters: Filters, extra: Record<string, string> = {}) {
  const query = new URLSearchParams(extra);
  if (filters.find) query.set('find', filters.find);
  if (filters.event) query.set('event', filters.event);
  if (filters.state !== 'all') query.set('state', filters.state);
  return query.size ? '?' + query : '';
}

type Entry = {
  rule: { event: string; isEnabled: boolean; pcode: string | null };
  extra: readonly string[];
  attention: boolean;
  terms: string[];
};

/** Номер среди всех правил основного события. Упоминание в другом событии не даёт второй записи в счётчике. */
export function ruleDirectory<T extends Entry>(rows: T[], filters: Filters, events: readonly string[]) {
  const totals = new Map<string, number>();
  const indexed = rows.map(item => {
    const position = (totals.get(item.rule.event) ?? 0) + 1;
    totals.set(item.rule.event, position);
    return { ...item, position };
  });
  const found = filterFields(indexed, filters.find, item => ({ text: item.terms, literal: [item.rule.pcode] }))
    .filter(item => !filters.event || item.rule.event === filters.event || item.extra.includes(filters.event));
  const enabled = found.filter(item => item.rule.isEnabled).length;
  const counts = { all: found.length, enabled, disabled: found.length - enabled, attention: found.filter(item => item.attention).length };
  const matches = found.filter(item => filters.state === 'all' || (filters.state === 'attention' ? item.attention : item.rule.isEnabled === (filters.state === 'enabled')));
  const sections = events.filter(event => !filters.event || filters.event === event).map(event => {
    const own = matches.filter(item => item.rule.event === event);
    const extra = matches.filter(item => item.extra.includes(event));
    return { event, own, extra, partial: own.length > 0 && own.length < (totals.get(event) ?? 0) };
  }).filter(section => section.own.length + section.extra.length);
  return { sections, counts, shown: matches.length };
}
