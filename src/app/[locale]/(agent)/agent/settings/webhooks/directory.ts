import { filterFields, listQuery } from '@/lib/list-search';

export const WEBHOOKS = '/agent/settings/webhooks';
export const VIEWS = ['all', 'enabled', 'disabled', 'failing', 'rules'] as const;
export const TABS = ['log', 'settings', 'security'] as const;
export const FILTERS = ['all', 'queued', 'failed', 'sent'] as const;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function fromParams(params: Record<string, unknown>) {
  return {
    find: listQuery(params),
    view: VIEWS.find(key => key === params.view) ?? 'all',
    tab: TABS.find(key => key === params.tab) ?? 'log',
    status: FILTERS.find(key => key === params.status) ?? 'all',
    cursor: typeof params.cursor === 'string' && UUID.test(params.cursor) ? params.cursor : '',
  };
}
export type Selection = ReturnType<typeof fromParams>;

/** В список возвращаем только поиск и отбор. Служебные сообщения и секреты в адрес не попадают. */
export function href(selection: Selection, id?: string, feedback?: { done?: string; error?: string; count?: string }) {
  const q = new URLSearchParams(feedback);
  if (selection.find) q.set('find', selection.find);
  if (selection.view !== 'all') q.set('view', selection.view);
  if (id && id !== 'new') {
    if (selection.tab !== 'log') q.set('tab', selection.tab);
    else {
      if (selection.status !== 'all') q.set('status', selection.status);
      if (selection.cursor) q.set('cursor', selection.cursor);
    }
  }
  return WEBHOOKS + (id ? '/' + encodeURIComponent(id) : '') + (q.size ? '?' + q.toString() : '');
}

export function directory<E extends string, T extends { name: string; url: string; isEnabled: boolean; events: E[]; failing: boolean }>(
  endpoints: T[], selection: Selection, label: (key: E) => string,
) {
  const matches = filterFields(endpoints, selection.find, row => ({
    text: [row.name, ...row.events.map(label)], literal: [row.url, ...row.events],
  }));
  const counts = { all: matches.length, enabled: 0, disabled: 0, failing: 0, rules: 0 };
  const rows = matches.filter(row => {
    const state = row.isEnabled ? 'enabled' : 'disabled';
    counts[state]++;
    if (row.failing) counts.failing++;
    if (!row.events.length) counts.rules++;
    return selection.view === 'all' || selection.view === state ||
      (selection.view === 'failing' && row.failing) || (selection.view === 'rules' && !row.events.length);
  });
  return { counts, rows };
}

export function deliveryPhase(item: { status: 'queued' | 'sent' | 'failed'; attempts: number }) {
  return item.status === 'queued' && item.attempts > 0 ? 'retry' : item.status;
}
