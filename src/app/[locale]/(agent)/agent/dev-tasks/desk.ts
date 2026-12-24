import { firstParam } from '@/lib/search-params';
import { ticketSearchNumber } from '@/lib/ticket-ref';
import { parseProblemRef } from '@/modules/hdp/api';
import { DEV_TASK_QUERY_MAX, DEV_TASK_SCOPES, DEV_TASK_STATES, DEV_TRACKERS } from '@/modules/hdw/api/dev-tasks';

export type Query = Record<string, string | string[] | undefined>;
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
export const taskId = (value?: string) => value && uuid.test(value) ? value : undefined;
export const deskPath = '/agent/dev-tasks';
export const feedback = ['status', 'created', 'linked', 'unlinked'] as const;
export const failures = ['forbidden', 'not_found', 'not_manual', 'invalid_input', 'invalid_url', 'already_linked', 'task_closed', 'task_not_found',
  'tracker_unavailable', 'transition_refused', 'merged', 'problem_closed'] as const;

export function readDesk(query: Query) {
  return {
    state: DEV_TASK_STATES.find((v) => v === firstParam(query.state)) ?? 'all',
    q: (firstParam(query.q) ?? '').trim().slice(0, DEV_TASK_QUERY_MAX),
    scope: DEV_TASK_SCOPES.find((v) => v === firstParam(query.scope)),
    tracker: DEV_TRACKERS.find((v) => v === firstParam(query.tracker)),
    cursor: taskId(firstParam(query.cursor)),
  };
}
export type Desk = ReturnType<typeof readDesk>;

export function deskParams(desk: Desk) {
  const params = new URLSearchParams();
  if (desk.state !== 'all') params.set('state', desk.state);
  if (desk.q) params.set('q', desk.q);
  if (desk.scope) params.set('scope', desk.scope);
  if (desk.tracker) params.set('tracker', desk.tracker);
  if (desk.cursor) params.set('cursor', desk.cursor);
  return params;
}

type Extra = Partial<Record<'task' | 'create' | 'after' | 'find' | 'source' | 'changed' | 'done' | 'error', string>>;
export function deskHref(desk: Desk, extra: Extra = {}) {
  const params = deskParams(desk);
  for (const [key, value] of Object.entries(extra)) if (value) params.set(key, value);
  return deskPath + (params.size ? '?' + params : '');
}

export function sourceRef(raw: string) {
  const ticket = ticketSearchNumber(raw);
  if (ticket) return { kind: 'ticket' as const, number: ticket };
  const problem = /^kp-/i.test(raw) && parseProblemRef(raw);
  return problem ? { kind: 'problem' as const, number: problem } : null;
}
