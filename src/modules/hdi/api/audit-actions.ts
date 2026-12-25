import 'server-only';

// Действия журнала аудита модуля идей: те, что он пишет сам. Их собирает src/audit-registry.ts (решение 0672).
export const HDI_AUDIT_ACTIONS = [
  // Следы обезличенной учётной записи: очередь исходящих и входящие письма (hdn), снимки имени автора идей (hdi).
  // Пишет система после user.anonymized (проверка W7, находки R3 и R11; решение 0162).
  'user.ideas_anonymized',
  // Идеи (веха M7): подача, правка автором до публикации, показ организации, модерация (публикация, отклонение,
  // объединение, правка текста модератором, правка перевода), заражённое изображение. Текста идеи в журнале нет.
  'idea.submitted',
  'idea.edited',
  'idea.org_visibility_changed',
  'idea.published',
  'idea.declined',
  'idea.merged',
  'idea.moderator_edited',
  'idea.translation_reviewed',
  'idea.file_infected',
  // Комментарии к идеям (веха M7, задача 7): удержан до модератора по находкам или ссылке, опубликован модератором,
  // скрыт с причиной. Текста комментария в журнале нет.
  'idea.comment_held',
  'idea.comment_published',
  'idea.comment_hidden',
  // Отбор месяца и статусы после выбора (веха M7, задача 9): снимок пятёрки, закрытие отбора без выбора, выбор идеи
  // месяца, смена статуса идеи (выбрана, в разработке, выпущена).
  'idea.cycle_created',
  'idea.cycle_lapsed',
  'idea.cycle_decided',
  'idea.status_changed',
] as const;
