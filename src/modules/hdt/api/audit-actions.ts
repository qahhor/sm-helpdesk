import 'server-only';

// Действия журнала аудита модуля обращений: те, что он пишет сам. Их собирает src/audit-registry.ts (решение 0672).
export const HDT_AUDIT_ACTIONS = [
  // Предел одновременных живых чатов сотрудника (веха C3, CH-38): меняет администратор.
  'staff.max_live_chats_changed',
  // Клиентская забота, контакты и кампании, загрузка данных заботы.
  'org.care_changed',
  'org.contact_changed',
  'org.campaign_changed',
  'org.care_imported',
  // Удаление файлов вложений по сроку хранения ночной задачей (ТЗ 14.6; волна 7, T2).
  'retention.attachments_expired',
  'retention.tickets_deleted',
  // Обращения (веха M2): создание, смена статуса и видимости. Текста обращения в журнале нет.
  'ticket.created',
  'ticket.team',
  'ticket.status_changed',
  'ticket.visibility_changed',
  // Клиент попросил закрыть открытое обращение (решение 0317): статус и признак причины, без текста.
  'ticket.close_requested',
  // Звонок привязан к обращению (веха C6, CH-47): направление и длительность, без номера.
  'ticket.call_added',
  // Смена режима обращения: живой чат и обычный (веха C3, CH-36, CH-40).
  'ticket.mode_changed',
  // Антивирус нашёл заражённый файл во вложении (решение 0027).
  'attachment.infected',
  // Действия сотрудника с обращением (веха M3). Текста обращения в журнале нет.
  'ticket.assigned',
  'ticket.priority_changed',
  'ticket.type_changed',
  'ticket.module_changed',
  'ticket.snoozed',
  'ticket.line_transferred',
  'ticket.line_returned',
  'ticket.merged',
  // Оценка в портале (FR-TK-11; план HDT1, Б4) и по ссылке из письма без входа (решение 0040).
  'ticket.rated',
  'ticket.rated_by_link',
  // Письма из "Неопознанных" (план M4, задача 11)
  'ticket.bound',
  'sender.blocked',
  'ticket.author_moved',
  // Чтение сотрудниками (волна 1, задача 8): открытие обращения не чаще раза в час на пару, каждая выдача файла.
  'ticket.viewed_by_staff',
  'attachment.downloaded_by_staff',
  // Пересчёт сроков открытых обращений после правки графика (план HDR2, 0.3): запуск администратором и итог.
  'sla.recalc_requested',
  'sla.recalculated',
  // Теги обращений (веха M8): справочник и постановка на обращение.
  'ticket.tag_added',
  'ticket.tag_removed',
  // Макросы (веха M8): настройка администратором и запуск сотрудником на обращении.
  'macro.run',
  // Показатели (веха M8): выгрузка CSV и заметка руководителя о разборе низкой оценки.
  'metrics.exported',
  // Выгрузка очереди в CSV (MR12, решение 0509).
  'queue.exported',
  'ticket.csat_reviewed',
  // Опрос NPS (план SQ1, решение 0421): заметка о разборе ответа критика.
  'nps.reviewed',
  // Проверка ответов сотрудника по чек-листу (план SQ1, решение 0425).
  'qa.reviewed',
  'qa.repeat',
  // AI-помощник (веха M5b): передача сотруднику, кнопки клиента под ответом помощника.
  'ticket.ai_handoff',
  'ticket.ai_feedback',
  // Принятие предложений разбора сотрудником (веха M5b, задача 7).
  'ticket.triage_accepted',
  // Отметка сотрудника "ответ уже был в знаниях" (волна W9, задача 4; решение 0184): номер обращения и решения.
  'ticket.knowledge_marked',
  'ticket.knowledge_unmarked',
] as const;
