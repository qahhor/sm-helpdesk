import { AUDIT_ACTIONS, type AuditAction } from '@/modules/hdc/api';

// Группы действий в отборе журнала аудита (аудит удобства 06.12.2026, А2; решение 0290): вместо списка из 268
// пунктов - разделы по смыслу. Группа берётся по началу кода действия (ticket.*, kb.*). Новое начало кода без группы
// попадает в "other", и тест каталога журнала это ловит: такое начало нужно добавить сюда.

const PREFIX_GROUP: Record<string, AuditGroupKey> = {
  ticket: 'tickets',
  attachment: 'tickets',
  sender: 'tickets',
  guest: 'tickets',
  client: 'tickets',
  staff: 'people',
  user: 'people',
  member: 'people',
  invitation: 'people',
  session: 'people',
  org: 'people',
  telegram: 'people',
  call: 'tickets',
  whatsapp: 'people',
  retention: 'people',
  kb: 'knowledge',
  solution: 'knowledge',
  candidate: 'knowledge',
  code: 'knowledge',
  search: 'knowledge',
  idea: 'ideas',
  devtask: 'ideas',
  problem: 'problems',
  announcement: 'problems',
  rule: 'automation',
  macro: 'automation',
  webhook: 'automation',
  tag: 'automation',
  template: 'automation',
  playbook: 'automation',
  sla: 'settings',
  settings: 'settings',
  notify: 'settings',
  secrets: 'settings',
  modules: 'settings',
  server: 'settings',
  channel: 'settings',
  outbox: 'settings',
  ops: 'settings',
  metrics: 'settings',
  audit: 'settings',
  agent: 'agents',
};

export const AUDIT_GROUP_KEYS = ['tickets', 'people', 'knowledge', 'ideas', 'problems', 'automation', 'settings', 'agents', 'other'] as const;
export type AuditGroupKey = (typeof AUDIT_GROUP_KEYS)[number];

/** Действия журнала по группам в порядке AUDIT_GROUP_KEYS; пустые группы не возвращаются. */
export function auditActionGroups(): { key: AuditGroupKey; actions: AuditAction[] }[] {
  const byGroup = new Map<AuditGroupKey, AuditAction[]>(AUDIT_GROUP_KEYS.map((key) => [key, []]));
  for (const action of AUDIT_ACTIONS) byGroup.get(PREFIX_GROUP[action.split('.')[0] ?? ''] ?? 'other')?.push(action);
  return AUDIT_GROUP_KEYS.map((key) => ({ key, actions: byGroup.get(key) ?? [] })).filter((group) => group.actions.length > 0);
}
