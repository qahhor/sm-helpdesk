-- Уведомления оценок и комментариев читателей (веха K3, поток В; KB-62, KB-60; решение 0232): плохая оценка статьи
-- владельцу (kb_feedback_bad) и комментарий клиента, который ждёт модерации (kb_comment_pending).
--
-- Порядок смены ограничения как в 0176 (W15, строка A2.3): предел ожидания блокировки, новое ограничение NOT VALID без
-- просмотра прежних строк, проверку прежних строк делает следующая миграция 0191 своей транзакцией. Перечень: все виды
-- NOTIFICATION_KINDS (src/modules/hdn/schema.ts) на момент слияния потока; веха K4, если добавит свои виды, пересоздаёт
-- ограничение с перечнем обеих вех. Сверка: tests/unit/migrations-notification-kinds.test.ts.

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
  'kb_block_review_requested', 'kb_block_review_returned', 'kb_block_review_approved',
  'kb_feedback_bad', 'kb_comment_pending'
)) NOT VALID;
COMMENT ON CONSTRAINT hdn_notifications_c1 ON hdn_notifications IS 'Виды уведомлений: перечень NOTIFICATION_KINDS модуля hdn';
COMMENT ON COLUMN hdn_notifications.kind IS 'Что произошло: ответ, смена статуса, упоминание, нарушение срока, уведомление правила автоматизации, правило приостановлено или выключено, закрытие задачи разработки, низкая оценка, события идей, предел расходов на AI (ai_budget, администраторам), обновление по известной проблеме (problem_update), смена статуса задачи разработки проблемы (problem_dev_task, владельцу), события согласования статей (kb_*, веха K2), согласования блока публичной статьи (kb_block_*, W15), плохая оценка статьи и комментарий на модерации (kb_feedback_bad, kb_comment_pending, веха K3) и другие';
