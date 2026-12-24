import { isLocale } from '@/i18n/locales';
import { firstParam } from '@/lib/search-params';
import { CANDIDATE_FOCUS, CANDIDATE_SORTS, isCandidateCursor } from '@/modules/hda/api/candidate-queue';
import { CANDIDATE_STATUSES, type CandidateStatus } from '@/modules/hda/api/constants';
import type { StatusTone } from '@/ui/components/StatusLabel';

export type QueueParams = Record<string, string | string[] | undefined>;
export const ids = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;
export const tones = { new: 'blue', accepted: 'teal', merged: 'green', rejected: 'gray' } as const satisfies Record<CandidateStatus, StatusTone>;
export const tabs = ['all', ...CANDIDATE_STATUSES] as const;

export function readQueue(params: QueueParams) {
  const status = tabs.find((value) => value === firstParam(params.status)) ?? 'new';
  const sort = CANDIDATE_SORTS.find((value) => value === firstParam(params.sort)) ?? 'sources';
  const focus = CANDIDATE_FOCUS.find((value) => value === firstParam(params.focus));
  const moduleId = firstParam(params.module) ?? '';
  const q = (firstParam(params.q) ?? '').trim().slice(0, 200);
  const lang = firstParam(params.lang) ?? '';
  const after = firstParam(params.after);
  return { status, q, moduleId: ids.test(moduleId) ? moduleId : undefined, locale: isLocale(lang) ? lang : undefined,
    focus, sort, after: isCandidateCursor(after, sort) ? after : undefined };
}

export type Queue = ReturnType<typeof readQueue>;

export function queueParams({ status, q, moduleId, locale, focus, sort, after }: Queue) {
  const params = new URLSearchParams();
  if (status !== 'new') params.set('status', status);
  if (q) params.set('q', q);
  if (moduleId) params.set('module', moduleId);
  if (locale) params.set('lang', locale);
  if (focus) params.set('focus', focus);
  if (sort !== 'sources') params.set('sort', sort);
  if (after) params.set('after', after);
  return params;
}

export function candidateHref(queue: Queue, id?: string) {
  const params = queueParams(queue);
  return '/agent/candidates' + (id ? '/' + id : '') + (params.size ? '?' + params : '');
}
