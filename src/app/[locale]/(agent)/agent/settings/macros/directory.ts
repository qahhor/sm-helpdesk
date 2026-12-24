import { filterList, listQuery } from '@/lib/list-search';
import type { ActionRowsOptions } from '../rules/ActionRows';
import type { ActionDraft } from '../rules/rule-draft';

export const BASE = '/agent/settings/macros';
export const STATES = ['all', 'enabled', 'disabled', 'invalid'] as const;
const KINDS = ['set_queue', 'assign', 'set_priority', 'add_tag', 'remove_tag', 'add_note', 'reply_template', 'snooze', 'set_status'];

export function macroFilters(input: Record<string, unknown>) {
  return {
    find: listQuery(input),
    kind: KINDS.find(item => item === input.kind) ?? '',
    state: STATES.find(item => item === input.state) ?? 'all',
  };
}
export type MacroFilters = ReturnType<typeof macroFilters>;

export function macroQuery(filters: MacroFilters, extra: Record<string, string> = {}) {
  const params = new URLSearchParams(extra);
  if (filters.find) params.set('find', filters.find);
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.state !== 'all') params.set('state', filters.state);
  return params.size ? '?' + params : '';
}

type Item = { name: string; kinds: string[]; summary: string; details: string; isEnabled: boolean; isValid: boolean };

export function macroDirectory<T extends Item>(items: T[], filters: MacroFilters) {
  const indexed = items.map((item, index) => ({
    ...item, position: index + 1,
    state: !item.isValid ? 'invalid' as const : item.isEnabled ? 'enabled' as const : 'disabled' as const,
  }));
  const matches = filterList(indexed, filters.find, item => [item.name, item.summary, item.details])
    .filter(item => !filters.kind || item.kinds.includes(filters.kind));
  const counts = { all: matches.length, enabled: 0, disabled: 0, invalid: 0 };
  for (const item of matches) counts[item.state]++;
  const rows = matches.filter(item => filters.state === 'all' || filters.state === item.state);
  return { rows, counts };
}

/** Подписи из доступных администратору справочников. Права на конкретное обращение проверяются при запуске. */
export function previewStep(row: ActionDraft, options: Pick<ActionRowsOptions, 'actions' | 'actionValues'>) {
  const title = options.actions.find(item => item.value === row.action)?.label ?? '';
  const value = row.action === 'add_note' ? row.text.trim() : row.action === 'snooze' ? row.value
    : options.actionValues[row.action]?.find(item => item.value === row.value)?.label ?? '';
  const ready = Boolean(title && value) && (row.action !== 'snooze' ||
    (Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 720));
  return { title, value, ready };
}
