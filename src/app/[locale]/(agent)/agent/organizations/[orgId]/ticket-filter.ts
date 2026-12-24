import type { Dates } from '@/i18n/dates';
import type { HistoryTicket } from '@/modules/hdt/api/history';

export type TicketFilters = { q: string; status: string; source: string };
export type TicketOptions = Record<'status' | 'source', Record<string, string>>;
export const noFilters: TicketFilters = { q: '', status: '', source: '' };

export function ticketRow({ number, title, status, source, createdOn }: HistoryTicket, d: Dates) {
  return { number, title, status, source, stamp: createdOn.toISOString(), time: d.dateTime(createdOn) };
}

export function tooShort(q: string) {
  const text = q.trim();
  return !!text && !/^\d+$/.test(text) && [...text].length < 3;
}

// Для возврата сохраняем обычные запросы. Почту, ссылки и длинные цифровые
// реквизиты передаём только серверному действию в теле запроса.
function canLink(q: string) {
  return /^SUP-\d{1,12}$/i.test(q.trim()) || !/[@/]|\d(?:[\s().-]*\d){4}/.test(q);
}

export function readTicketFilters(params: Pick<URLSearchParams, 'get'>, options: TicketOptions): TicketFilters {
  const status = params.get('ticketStatus') ?? '';
  const source = params.get('ticketSource') ?? '';
  return {
    q: params.get('ticketQ')?.slice(0, 120) ?? '',
    status: Object.hasOwn(options.status, status) ? status : '',
    source: Object.hasOwn(options.source, source) ? source : '',
  };
}

export function ticketParams(current: URLSearchParams, { q, status, source }: TicketFilters) {
  const params = new URLSearchParams(current);
  const fields = { ticketQ: canLink(q) ? q : '', ticketStatus: status, ticketSource: source };
  for (const [key, value] of Object.entries(fields)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  return params;
}

export function queueHref(orgId: string, { q, status, source }: TicketFilters) {
  if (!canLink(q) || tooShort(q)) return undefined;
  const params = new URLSearchParams({ queue: 'all', org: orgId });
  if (q.trim()) params.set('q', q.trim());
  if (status) params.set('status', status);
  if (source) params.set('channel', source);
  return '/agent/queues?' + params;
}
