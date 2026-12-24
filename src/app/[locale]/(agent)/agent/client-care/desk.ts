import { firstParam } from '@/lib/search-params';

export const careRoot = '/agent/client-care';

// Переходы по делу и возврат используют только поля очереди. Внешних адресов и текста заметок нет.
export function careDesk(params: Record<string, string | string[] | undefined>) {
  const value = (key: string) => firstParam(params[key])?.trim();
  const closed = value('status') === 'closed';
  const mine = value('mine') === '1';
  const risk = !closed && value('risk') === '1';
  const overdue = !closed && value('overdue') === '1';
  const fields: Record<string, string> = {};
  for (const key of ['q', 'orgId', 'category', 'signal', 'status', 'ownerId', 'before']) {
    if ((key === 'before' && !closed) || (key === 'ownerId' && mine)) continue;
    const text = value(key);
    if (text) fields[key] = text;
  }
  const list = new URLSearchParams({
    ...fields, ...(mine ? { mine: '1' } : {}), ...(risk ? { risk: '1' } : {}), ...(overdue ? { overdue: '1' } : {}),
  }).toString();
  return { fields, filters: { ...fields, mine, risk, overdue }, closed, list };
}

export function caseHref(caseId: string, list: string) {
  return careRoot + '/' + caseId + (list ? '?' + new URLSearchParams({ list }) : '');
}

export function savedList(value: unknown) {
  if (typeof value !== 'string' || value.length > 2400) return '';
  return careDesk(Object.fromEntries(new URLSearchParams(value))).list;
}

export function queueReturn(value: unknown) {
  const list = savedList(value);
  return careRoot + (list ? '?' + list : '');
}

export function taskKey(status: string, owner: string | null) {
  if (status === 'closed') return 'closed';
  if (!owner) return 'assign';
  if (status === 'review') return 'checkTask';
  return status === 'working' ? 'workTask' : 'callTask';
}

// В справочнике могут быть тёзки. Так же различаем их в списке, фильтре и при передаче дела.
export function ownerNames(staff: readonly { name: string; userId: string }[]) {
  return new Map(staff.map(p => [p.userId,
    staff.some(other => other.name === p.name && other.userId !== p.userId) ? p.name + ' · ' + p.userId.slice(-6) : p.name,
  ]));
}
