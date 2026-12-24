import { searchRank } from '@/lib/search';
import { normalize } from '@/lib/search-words';
import { firstParam } from '@/lib/search-params';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';

export const GROUPS = ['waiting', 'mine', 'ai'] as const;
export const VIEWS = ['all', ...GROUPS, 'reply'] as const;

export type ChatLocation = { view: (typeof VIEWS)[number]; order: 'waiting' | 'recent'; q: string };
type Search = Partial<Record<'view' | 'order' | 'q', string | string[]>>;
export type ChatRow = {
  number: number;
  group: (typeof GROUPS)[number];
  name: string;
  contact: string;
  title: string;
  preview: string;
  lastAuthor: string;
  since: number;
  due: number | null;
  /** С какого момента срок близок. */
  soon: number | null;
};

export function chatLocation(search: Search): ChatLocation {
  return {
    view: VIEWS.find((v) => v === firstParam(search.view)) ?? 'all',
    order: firstParam(search.order) === 'recent' ? 'recent' : 'waiting',
    q: firstParam(search.q)?.trim().slice(0, 100) ?? '',
  };
}

export function chatHref({ view, order, q }: ChatLocation, number?: number): string {
  const params = new URLSearchParams();
  if (number) params.set('inbox', 'chats');
  if (view !== 'all') params.set('view', view);
  if (order !== 'waiting') params.set('order', order);
  if (q) params.set('q', q);
  return (number ? ticketPath(number) : '/agent/chats') + (params.size ? '?' + params : '');
}

export function readChatSource(source: string): ChatLocation | null {
  const [path, query] = source.split('?', 2);
  const params = new URLSearchParams(query);
  if (!/^\/[a-z]{2}\/agent\/tickets\/(?:SUP-)?\d{1,12}$/i.test(path) || params.has('queue') || params.getAll('inbox').length !== 1 || params.get('inbox') !== 'chats') return null;
  return chatLocation(Object.fromEntries(params));
}

// Отсчёт по 19.14 идёт от последней публичной реплики. Чат, где ответили мы, не опережает ждущего клиента.
export const needsReply = (row: ChatRow) => row.group !== 'ai' && row.lastAuthor === 'client';

export function chatRows(rows: ChatRow[], location: ChatLocation): ChatRow[] {
  const terms = normalize(location.q).split(/\s+/u).filter(Boolean);
  const rank = (row: ChatRow) => needsReply(row) ? 0 : row.group === 'ai' ? 2 : 1;
  return rows.filter((row) => {
    if (location.view === 'reply' ? !needsReply(row) : location.view !== 'all' && location.view !== row.group) return false;
    if (!terms.length) return true;
    const text = normalize([formatTicketRef(row.number), row.contact, row.name, row.title, row.preview].join(' '));
    return terms.every((term) => /^#\d+$/.test(term) ? String(row.number) === term.slice(1) : searchRank(text,term) !== null || searchRank(row.name+' '+row.contact,term,'name') !== null);
  }).sort((a, b) => location.order === 'recent'
    ? b.since - a.since || b.number - a.number
    : rank(a) - rank(b) || a.since - b.since || a.number - b.number);
}

export function nextChat(rows: ChatRow[], location: ChatLocation, current: number) {
  const list = chatRows(rows, location);
  const index = list.findIndex((row) => row.number === current);
  return list[index + 1]?.number;
}
