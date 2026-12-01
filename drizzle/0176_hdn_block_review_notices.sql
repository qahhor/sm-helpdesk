-- Уведомления согласования повторно используемого блока публичной статьи (W15, строка A2.1, решение 0225) и порядок
-- смены ограничения видов (W15, строка A2.3; долг K2 B11): запрос рецензенту, возврат и утверждение авторам.
--
-- 0166 пересобирала ограничение без предела ожидания и с полным просмотром таблицы под блокировкой ACCESS EXCLUSIVE.
-- Здесь предел ожидания стоит, новое ограничение добавляется NOT VALID: просмотра прежних строк нет, блокировка
-- короткая, а новые и изменённые строки проверяются сразу. Прежние строки проверяет следующая миграция 0177 своей
-- транзакцией (VALIDATE CONSTRAINT берёт SHARE UPDATE EXCLUSIVE и записи в таблицу не мешает). Перечень: все виды
-- NOTIFICATION_KINDS (src/modules/hdn/schema.ts), его сверяет tests/unit/migrations-notification-kinds.test.ts.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdn_notifications DROP CONSTRAINT hdn_notifications_c1;
ALTER TABLE hdn_notifications ADD CONSTRAINT hdn_notifications_c1 CHECK (kind IN (
  'ticket_created', 'ticket_reply', 'ticket_status', 'ticket_resolved', 'waiting_reminder', 'client_replied',
  'mention', 'sla_breach', 'snooze_returned', 'update_due', 'holidays_reminder', 'telegram_linked', 'rule', 'rule_disabled',
  'dev_task_closed', 'csat_low', 'rule_paused',
  'idea_published', 'idea_declined', 'idea_status', 'idea_merged', 'idea_comment_hidden', 'idea_official_reply',
  'idea_cycle', 'idea_moderation_due', 'idea_dev_task_closed',
  'ai_budget', 'problem_update', 'problem_dev_task',
  'kb_review_requested', 'kb_review_returned', 'kb_review_approved', 'kb_follow_up_requested', 'kb_schedule_stale',
  'kb_verify_due', 'kb_verify_escalated',
  'kb_block_review_requested', 'kb_block_review_returned', 'kb_block_review_approved'
)) NOT VALID;
COMMENT ON CONSTRAINT hdn_notifications_c1 ON hdn_notifications IS 'Виды уведомлений: перечень NOTIFICATION_KINDS модуля hdn';
COMMENT ON COLUMN hdn_notifications.kind IS 'Что произошло: ответ, смена статуса, упоминание, нарушение срока, уведомление правила автоматизации, правило приостановлено или выключено, закрытие задачи разработки, низкая оценка, события идей, предел расходов на AI (ai_budget, администраторам), обновление по известной проблеме (problem_update), смена статуса задачи разработки проблемы (problem_dev_task, владельцу), события согласования статей (kb_*, веха K2), согласования блока публичной статьи (kb_block_*, W15) и другие';
