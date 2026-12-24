import type { StatusTone } from '@/ui/components/StatusLabel';

export const campaignRoot = '/agent/contacts?view=campaigns';
export const sources = ['manual', 'silent', 'renewal', 'control'] as const;
export const states = ['draft', 'active', 'paused', 'completed', 'cancelled'] as const;
export const campaignFilters = ['find', 'state', 'purpose', 'source', 'member'] as const;
export type ReadQuery = (key: string) => string | undefined;
export function campaignParams(get: ReadQuery, offset = 0) {
  const params = new URLSearchParams();
  for (const k of campaignFilters) {
    const value = get(k)?.trim().slice(0,100);
    if (value) params.set(k,value);
  }
  if (offset > 0 && offset <= 1000000 && offset % 50 === 0) params.set('listPage', String(offset));
  return params;
}
export function campaignHref(params: URLSearchParams, patch: Record<string,string> = {}) {
  const next = new URLSearchParams(params);
  for (const [k,v] of Object.entries(patch)) {
    if (v) next.set(k,v);
    else next.delete(k);
  }
  return campaignRoot + (next.size ? '&' + next.toString() : '');
}
export function campaignTone(key: string): StatusTone {
  switch (key) {
    case 'draft': return 'blue';
    case 'active': return 'green';
    case 'paused': return 'orange';
    case 'completed': return 'teal';
    default: return 'gray';
  }
}
export function campaignActions(status: string, launch: boolean, open: number, enabled: boolean) {
  if (status === 'draft') return enabled && launch ? ['launch','cancel'] : ['cancel'];
  if (status === 'active' || status === 'paused') {
    const actions = status === 'active' ? ['pause'] : enabled ? ['resume'] : [];
    if (open === 0) actions.push('complete');
    return [...actions,'cancel'];
  }
  return [];
}
export function summarizeTasks(value?: {total:number; open:number; cancelled:number; waiting:number; late:number}) {
  const stats = value ?? {total:0,open:0,cancelled:0,waiting:0,late:0};
  return {...stats, done:stats.total - stats.open - stats.cancelled};
}

export function campaignIssue(form: FormData, now: number) {
  const read = (key:string) => String(form.get(key) ?? '').trim();
  const local = (key:string) => Date.parse(read(key) + '+05:00');
  const due = local('due');
  if (!Number.isFinite(due) || due <= now) return 'dueError';
  if ((read('starts') && local('starts') >= due) || (read('ends') && local('ends') < due)) return 'periodError';
  if (!form.has('days') || read('from') >= read('until')) return 'windowError';
  if (read('mode') === 'manual') {
    const count = form.getAll('ids').length + read('import').split(/[\s,;]+/).filter(Boolean).length;
    const csv = form.get('csv');
    const file = csv instanceof File && csv.size > 0;
    if ((!count && !file) || (file && count) || count > 500) return 'listError';
  }
  return null;
}
