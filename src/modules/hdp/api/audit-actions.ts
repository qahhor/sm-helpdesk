import 'server-only';

// Действия журнала аудита модуля известных проблем: те, что он пишет сам. Их собирает src/audit-registry.ts (решение 0672).
export const HDP_AUDIT_ACTIONS = [
  // Известные проблемы (веха M5c): создание, правка, статус, признак показа, сигнатуры, публичный текст, привязка
  // обращения и отвязка. Текста проблемы и обращения в журнале нет.
  'problem.created',
  'problem.updated',
  'problem.status_changed',
  'problem.outage_saved',
  'problem.shown_changed',
  'problem.signature_added',
  'problem.signature_removed',
  'problem.translation_saved',
  'ticket.problem_linked',
  // Рассылка обновления или закрытия проблемы подтверждена (веха M5c, задача 5): число получателей, без текста.
  'problem.broadcast_confirmed',
  // Рассылка доставлена частично: предел попыток пройден (решение 0173). Числа доставленных и недоставленных, без текста.
  'problem.broadcast_partial',
  // Текст оригинала изменён: принятые машинные переводы сняты с показа (независимая проверка M5c, решение 0109).
  'problem.translations_outdated',
  // Объявления (веха M5c, задача 6): создание и правка, досрочное окончание. Текста объявления в журнале нет.
  'announcement.saved',
  'announcement.ended',
  'announcement.translations_outdated',
  'ticket.problem_unlinked',
  // Черновик известной проблемы от AI-сотрудника и всплеска (веха M8b, задача 6, решение 20).
  'problem.draft_accepted',
  'problem.proposals_linked',
  'problem.draft_rejected',
] as const;
