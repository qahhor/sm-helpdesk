import 'server-only';

// Действия журнала аудита модуля автоматизации: те, что он пишет сам. Их собирает src/audit-registry.ts (решение 0672).
export const HDW_AUDIT_ACTIONS = [
  // Правила автоматизации (веха M8): настройка администратором, срабатывание на обращении, защита от зацикливания, пробный прогон.
  'rule.created',
  'rule.updated',
  'rule.enabled',
  'rule.disabled',
  'rule.moved',
  'rule.deleted',
  'rule.restored',
  'rule.applied',
  'rule.disabled_loop',
  // Защита от зацикливания приостановила правило на одном обращении (проверка вехи M8, находка S1).
  'rule.paused_loop',
  'rule.dry_run',
  // Исходящие вебхуки (веха M8): список адресов, смена секрета, проверочная отправка. Секрета в журнале нет.
  'webhook.created',
  'webhook.updated',
  'webhook.deleted',
  'webhook.secret_rotated',
  'webhook.test_sent',
  // Повтор неуспешной доставки вручную (GAP1, А8, решение 0528).
  'webhook.delivery_retried',
  'webhook.deliveries_retried',
  // Макросы (веха M8): настройка администратором и запуск сотрудником на обращении.
  'macro.created',
  'macro.updated',
  'macro.moved',
  'macro.deleted',
  // Передача в разработку (веха M8): привязка обращения к задаче, снятие привязки, смена статуса задачи.
  'devtask.linked',
  'devtask.unlinked',
  'devtask.status_changed',
] as const;
