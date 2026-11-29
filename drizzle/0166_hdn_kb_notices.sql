-- Уведомления согласования статей (веха K2, задача 6; ТЗ 18.6 SK1 шаг 4, SK7; решение 19 плана K2, docs/decisions/0210).
-- Семь новых видов в колокольчике: запрос на проверку, возврат автору, утверждение, последующая проверка срочной
-- правки, устаревшая отложенная публикация, проверка актуальности владельцу и управляющим после 14 суток.
--
-- Ограничение пересобирается списком "все виды src/modules/hdn/schema.ts (NOTIFICATION_KINDS) на момент слияния"
-- (правило развода плана K2): если K1 тоже добавит вид (просьба передать черновик, KB-45), вторая по слиянию веха
-- пересобирает список с видами обеих. Миграции K1 (0148-0159) эта не касается.

ALTER TABLE hdn_notifications DROP CONSTRAINT hdn_notifications_c1;
ALTER TABLE hdn_notifications ADD CONSTRAINT hdn_notifications_c1 CHECK (kind IN (
  'ticket_created', 'ticket_reply', 'ticket_status', 'ticket_resolved', 'waiting_reminder', 'client_replied',
  'mention', 'sla_breach', 'snooze_returned', 'update_due', 'holidays_reminder', 'telegram_linked', 'rule', 'rule_disabled',
  'dev_task_closed', 'csat_low', 'rule_paused',
  'idea_published', 'idea_declined', 'idea_status', 'idea_merged', 'idea_comment_hidden', 'idea_official_reply',
  'idea_cycle', 'idea_moderation_due', 'idea_dev_task_closed',
  'ai_budget', 'problem_update', 'problem_dev_task',
  'kb_review_requested', 'kb_review_returned', 'kb_review_approved', 'kb_follow_up_requested', 'kb_schedule_stale',
  'kb_verify_due', 'kb_verify_escalated'
));
COMMENT ON CONSTRAINT hdn_notifications_c1 ON hdn_notifications IS 'Виды уведомлений: перечень NOTIFICATION_KINDS модуля hdn';
COMMENT ON COLUMN hdn_notifications.kind IS 'Что произошло: ответ, смена статуса, упоминание, нарушение срока, уведомление правила автоматизации, правило приостановлено или выключено, закрытие задачи разработки, низкая оценка, события идей, предел расходов на AI (ai_budget, администраторам), обновление по известной проблеме (problem_update), смена статуса задачи разработки проблемы (problem_dev_task, владельцу), события согласования статей (kb_*, веха K2) и другие';
