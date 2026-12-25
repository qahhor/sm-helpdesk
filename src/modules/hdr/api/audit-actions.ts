import 'server-only';

// Действия журнала аудита модуля справочников: те, что он пишет сам. Их собирает src/audit-registry.ts (решение 0672).
export const HDR_AUDIT_ACTIONS = [
  // Сценарии разговора с клиентом.
  'org.script_changed',
  // Загрузка справочника модулей командой hub modules:import.
  'modules.imported',
  // Правка справочника модулей с экрана настроек (план HDR2, 0.1).
  'modules.created',
  'modules.updated',
  'modules.hidden',
  'modules.restored',
  'modules.moved',
  // Памятки первой линии и шаблоны ответов (веха M3).
  'playbook.saved',
  'template.saved',
  // Сроки SLA и рабочий календарь (веха M3).
  'sla.policy_changed',
  // Сроки по категории клиента (план SQ1, решение 0424).
  'sla.category_policy_changed',
  'sla.calendar_changed',
  'sla.holidays_changed',
  // Теги обращений (веха M8): справочник и постановка на обращение.
  'tag.created',
  'tag.updated',
  'tag.deleted',
  'tag.merged',
] as const;
