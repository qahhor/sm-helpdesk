import { AUDIT_ACTIONS, type AuditAction } from '@/audit-registry';

// Группы действий журнала аудита (аудит удобства 06.12.2026, А2; решение 0290): вместо списка из сотен пунктов -
// разделы по смыслу. Группа берётся по началу кода действия (ticket.*, kb.*). Новое начало кода без группы попадает в
// "other", и тест каталога журнала это ловит: такое начало нужно добавить сюда. С UX7 (решение 5 плана, Н6) по группе
// журнал и отбирается, поэтому группы лежат в модуле журнала, а не на странице.

const PREFIX_GROUP: Record<string, AuditGroupKey> = {
  ticket: 'tickets',
  nps: 'tickets',
  qa: 'tickets',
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
  hrm: 'people',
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
  // Выгрузка очереди в CSV (MR12, решение 0509): действие над списком обращений.
  queue: 'tickets',
  audit: 'settings',
  agent: 'agents',
};

export const AUDIT_GROUP_KEYS = ['tickets', 'people', 'knowledge', 'ideas', 'problems', 'automation', 'settings', 'agents', 'other'] as const;
export type AuditGroupKey = (typeof AUDIT_GROUP_KEYS)[number];

/**
 * Группы карточки "Последние изменения" на главной настроек (план HDC1, шаг 5; ответ владельца на вопрос 1 плана):
 * изменения конфигурации. Входы, люди и действия с обращениями в карточку не попадают.
 */
export const RECENT_CHANGES_GROUPS: AuditGroupKey[] = ['automation', 'settings', 'agents'];

const groupOf = (action: AuditAction): AuditGroupKey => PREFIX_GROUP[action.split('.')[0] ?? ''] ?? 'other';

/** Действия журнала по группам в порядке AUDIT_GROUP_KEYS; пустые группы не возвращаются. */
export function auditActionGroups(): { key: AuditGroupKey; actions: AuditAction[] }[] {
  const byGroup = new Map<AuditGroupKey, AuditAction[]>(AUDIT_GROUP_KEYS.map((key) => [key, []]));
  for (const action of AUDIT_ACTIONS) byGroup.get(groupOf(action))?.push(action);
  return AUDIT_GROUP_KEYS.map((key) => ({ key, actions: byGroup.get(key) ?? [] })).filter((group) => group.actions.length > 0);
}

/** Действия одной группы: отбор журнала по группе (Н6). У пустой группы пустой список. */
export function auditGroupActions(key: AuditGroupKey): AuditAction[] {
  return AUDIT_ACTIONS.filter((action) => groupOf(action) === key);
}
