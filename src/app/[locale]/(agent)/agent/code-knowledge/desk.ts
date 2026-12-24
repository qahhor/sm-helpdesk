import { firstParam } from '@/lib/search-params';
import { formatTicketRef, ticketSearchNumber } from '@/lib/ticket-ref';
import { CODE_CHANGE_KINDS, CODE_ENTRY_STATUSES, CODE_KINDS } from '@/modules/hda/api/constants';

export type Search = Record<string, string | string[] | undefined>;
export const deskPath = '/agent/code-knowledge';
export const states = [...CODE_ENTRY_STATUSES, 'all'] as const;
const pick = <T extends string>(values: readonly T[], raw?: string) => values.find(value => value === raw);

export function parseDesk(search: Search) {
  const field = (name: string) => firstParam(search[name])?.trim() ?? '';
  const moduleCode = field('module');
  return {
    status: pick(states, field('status')) ?? 'draft',
    module: /^[a-z0-9][a-z0-9_.-]{0,79}$/.test(moduleCode) ? moduleCode : undefined,
    kind: pick(CODE_KINDS, field('kind')),
    change: pick(CODE_CHANGE_KINDS, field('change')),
    page: /^\d+$/.test(field('page')) ? Math.min(1000, Number(field('page'))) : 0,
    q: field('q').slice(0, 200),
    ticket: ticketSearchNumber(field('ticket')),
  };
}
export type Desk = ReturnType<typeof parseDesk>;

export function deskQuery(desk: Desk) {
  const params = new URLSearchParams();
  if (desk.status !== 'draft') params.set('status', desk.status);
  for (const key of ['q', 'module', 'kind', 'change'] as const) {
    const value = desk[key];
    if (value) params.set(key, value);
  }
  if (desk.ticket) params.set('ticket', formatTicketRef(desk.ticket));
  if (desk.page) params.set('page', String(desk.page));
  return params.toString();
}

export function deskHref(desk: Desk, patch: Partial<Desk> = {}, path = deskPath) {
  const query = deskQuery({ ...desk, ...patch });
  return query ? `${path}?${query}` : path;
}

// В формах передаём только параметры. Адрес назначения задаёт сервер.
export function restoreDesk(query: string, path = deskPath) {
  return deskHref(parseDesk(Object.fromEntries(new URLSearchParams(query))), {}, path);
}
