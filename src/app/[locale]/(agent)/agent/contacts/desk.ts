import { reportParams } from './report-view';
import { reviewParams } from './review';
import type { StatusTone } from '@/ui/components/StatusLabel';

export const deskRoot = '/agent/contacts';
export const filterKeys = [
  'orgId', 'personId', 'ticketId', 'callId', 'taskId', 'campaignId', 'ownerId', 'status', 'goal',
  'channel', 'category', 'day', 'contactLanguage', 'result', 'search',
] as const;

// Возвращаемся только в очередь CC1. Без id разговора, служебных параметров и произвольных URL.
export function deskParams(value: string) {
  const clean = new URLSearchParams();
  const source = new URLSearchParams(value.slice(0, 2048));
  if (source.get('view') === 'report') return reportParams(k => source.get(k));
  if (source.get('view') === 'review') {
    const review = reviewParams(k => source.get(k));
    const page = Number(source.get('page'));
    if (page > 0 && page <= 1000000 && page % 50 === 0) review.set('page', String(page));
    return review;
  }
  for (const key of filterKeys) {
    const field = source.get(key)?.trim();
    if (field) clean.set(key, field.slice(0, 100));
  }
  if (source.get('mine') === '1') {
    clean.delete('ownerId');
    clean.set('mine', '1');
  }
  if (!clean.has('orgId')) clean.delete('personId');
  if (source.get('view') === 'wrap') clean.set('view', 'wrap');
  const offset = Number(source.get('page'));
  if (offset > 0 && offset <= 1000000 && offset % 50 === 0) clean.set('page', String(offset));
  return clean;
}

export function deskHref(base: URLSearchParams, changes?: Record<string, string>) {
  const next = new URLSearchParams(base);
  if (changes) {
    next.delete('page');
    if ('orgId' in changes && changes.orgId !== base.get('orgId')) next.delete('personId');
    for (const [key, field] of Object.entries(changes)) {
      if (field) next.set(key, field);
      else next.delete(key);
    }
  }
  return deskRoot + (next.size ? '?' + next.toString() : '');
}

export function recordHref(key: 'taskId' | 'id', id: string, queue: URLSearchParams) {
  return deskHref(new URLSearchParams(), { [key]: id, back: queue.toString() });
}

export function toneFor(key: string): StatusTone {
  switch (key) {
    case 'wrong': case 'failed': case 'technical': case 'overdue': return 'danger';
    case 'resolved': case 'done': case 'closed': return 'green';
    case 'verify': case 'busy': case 'missed': case 'interrupted': case 'wrap': case 'uncertain': return 'orange';
    case 'scheduled': case 'callback': return 'purple';
    case 'open': case 'transfer': return 'blue';
    case 'ready': return 'teal';
    default: return 'gray';
  }
}
