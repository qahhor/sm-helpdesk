import 'server-only';

// Действия журнала аудита модуля ядра: те, что он пишет сам, и общие, которые пишут
// несколько модулей. Их собирает src/audit-registry.ts (решение 0672).
export const HDC_AUDIT_ACTIONS = [
  // Настройки почты и уведомлений (план M4, задача 12)
  'settings.changed',
  // Замена ключа шифрования (волна 1, задача 7)
  'secrets.resealed',
  // Эксплуатация (план подготовки M9, задача 3): команда hub ops:backup-mark отметила удачную резервную копию.
  'ops.backup_marked',
  // Поиск (план W6, решения 3 и 12): команда hub создала ключи Typesense (без значений) и построила индекс заново.
  'search.keys_created',
  'search.reindexed',
  'search.sync_requested',
  'search.reindex_requested',
  // Выгрузка журнала аудита администратором (аудит удобства 06.12.2026, А6; решение 0290).
  'audit.exported',
] as const;
