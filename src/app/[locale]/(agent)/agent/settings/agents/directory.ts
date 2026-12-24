import { filterList, listQuery } from '@/lib/list-search';
import type { AgentTokenView } from '@/modules/hda/api/agent-admin';

export const AGENTS = '/agent/settings/agents';
export const VIEWS = ['all', 'active', 'expired', 'revoked', 'write', 'events'] as const;
export type Selection = ReturnType<typeof fromParams>;

export function fromParams(params: Record<string, unknown>) {
  return { find: listQuery(params), view: VIEWS.find(key => key === params.view) ?? 'all' };
}

export function href(selection: Selection, id?: string, extra?: Record<string, string>) {
  const query = new URLSearchParams(extra);
  if (selection.find) query.set('find', selection.find);
  if (selection.view !== 'all') query.set('view', selection.view);
  return AGENTS + (id ? '/' + encodeURIComponent(id) : '') + (query.size ? '?' + query : '');
}

// В счётчики доступа включаем только действующие токены. Список инструментов отозванного ключа исторический.
export function directory<T extends Pick<AgentTokenView, 'name' | 'state' | 'writeTools' | 'isEventParent'>>(tokens: T[], selection: Selection) {
  const matches = filterList(tokens, selection.find, row => [row.name]);
  const counts = { all: matches.length, active: 0, expired: 0, revoked: 0, write: 0, events: 0 };
  const rows = matches.filter(row => {
    counts[row.state]++;
    const write = row.state === 'active' && row.writeTools > 0;
    const events = row.state === 'active' && row.isEventParent;
    if (write) counts.write++;
    if (events) counts.events++;
    return selection.view === 'all' || selection.view === row.state ||
      (selection.view === 'write' && write) || (selection.view === 'events' && events);
  });
  return { rows, counts };
}

export function matchesTool(option: { label: string; value: string }, query: string) {
  return (option.label + ' ' + option.value).toLowerCase().includes(query.trim().toLowerCase());
}
