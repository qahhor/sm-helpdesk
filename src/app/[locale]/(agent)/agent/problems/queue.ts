import { firstParam } from '@/lib/search-params';
import { PROBLEM_KINDS, PROBLEM_STATUSES } from '@/modules/hdp/api';

export type QueueParams = Record<string, string | string[] | undefined>;
export const ids = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;
export const tabs = ['all', 'active', ...PROBLEM_STATUSES] as const;
export const visibility = ['shown', 'hidden'] as const;
export const sorts = ['recent', 'impact'] as const;

export function readQueue(params: QueueParams) {
  const moduleId = firstParam(params.module) ?? '';
  const after = firstParam(params.after) ?? '';
  return {
    status: tabs.find((v) => v === firstParam(params.status)) ?? 'all',
    q: (firstParam(params.q) ?? '').trim().slice(0, 200),
    kind: PROBLEM_KINDS.find((v) => v === firstParam(params.kind)),
    moduleId: ids.test(moduleId) ? moduleId : undefined,
    visibility: visibility.find((v) => v === firstParam(params.visibility)),
    sort: sorts.find((v) => v === firstParam(params.sort)) ?? 'recent',
    after: /^[1-9]\d{0,11}$/.test(after) ? after : undefined,
  };
}

export type Queue = ReturnType<typeof readQueue>;

export function queueQuery(queue: Queue) {
  const params = new URLSearchParams();
  if (queue.status !== 'all') params.set('status', queue.status);
  if (queue.q) params.set('q', queue.q);
  if (queue.kind) params.set('kind', queue.kind);
  if (queue.moduleId) params.set('module', queue.moduleId);
  if (queue.visibility) params.set('visibility', queue.visibility);
  if (queue.sort !== 'recent') params.set('sort', queue.sort);
  if (queue.after) params.set('after', queue.after);
  return params.toString();
}

export function returnQueue(raw?: string) {
  return readQueue(Object.fromEntries(new URLSearchParams(raw?.slice(0, 3200))));
}

export function problemHref(queue: Queue, number?: number, tab?: string) {
  const back = queueQuery(queue);
  if (!number) return '/agent/problems' + (back ? '?' + back : '');
  const params = new URLSearchParams();
  if (tab) params.set('tab', tab);
  if (back) params.set('back', back);
  return '/agent/problems/' + number + (params.size ? '?' + params : '');
}
