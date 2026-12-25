import 'server-only';

// Действия журнала аудита модуля каналов связи: те, что он пишет сам. Их собирает src/audit-registry.ts (решение 0672).
export const HDH_AUDIT_ACTIONS = [
  // Аккаунты каналов этапа 3 (веха C0, CH-20): создание и включение или выключение. Ключа вебхука в журнале нет.
  'channel.account_created',
  'channel.account_changed',
  // Удаление канала, через который ничего не приходило, и откат подключения без секретов (HDH1, Б10, К1).
  'channel.account_deleted',
  'channel.visitor_blocked',
  // Группа проекта привязана к организации, отвязана, изменён язык бота (веха C2, CH-24, C-T5).
  'channel.group_linked',
  'channel.group_unlinked',
  'channel.group_changed',
  // Отказ подключить бота с выключенным режимом приватности и отказ привязать группу, где у бота права администратора
  // (веха CA, CH-55, решение 0312). Токена бота в журнале нет.
  'channel.connect_refused',
  'channel.group_refused',
  // Несколько аккаунтов каждого вида (план EXT1-2, решение 0340): секреты аккаунта сохранены (имена, без значений),
  // выбран основной аккаунт вида.
  'channel.secrets_saved',
  'channel.primary_set',
  // Виджеты сайтов и профиль канала (план EXT1-3): профиль сохранён (было и стало), адреса сайтов виджета изменены.
  'channel.profile_saved',
  'channel.origins_saved',
  // Телефония (веха C6, решение 0271): внутренний номер сотрудника задан или снят; звонок отмечен "не клиент";
  // звонок из обращения запрошен у АТС. Номеров телефонов в журнале нет.
  'channel.extension_set',
  'call.not_client',
  'call.originated',
  // Записи и расшифровка (веха C7, решение 0273): запись и расшифровка включены или выключены (с основанием),
  // прослушивание записи, запрос расшифровки, открытие текста расшифровки. Ни ссылок, ни текста в журнале нет.
  'channel.recording_changed',
  'channel.transcription_changed',
  'channel.voice_auto_changed',
  'call.recording_listened',
  'call.transcript_requested',
  'call.transcript_read',
  'call.transcript_rated',
] as const;
