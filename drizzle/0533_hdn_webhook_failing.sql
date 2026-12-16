-- HDW1, часть Д (решение 0580): вид уведомления webhook_failing. Администраторам, когда адрес вебхука перестал
-- принимать доставки: первая окончательно неуспешная доставка после успешной (или первой). Следующие неудачи того
-- же сбоя уведомления не ставят, успешная доставка закрывает сбой. Адрес при этом не выключается: выключение
-- отменило бы ждущие доставки, и события за время сбоя пропали бы.
--
-- Перечень: все виды NOTIFICATION_KINDS (src/modules/hdn/schema.ts), как в 0281, плюс webhook_failing. Новое
-- ограничение NOT VALID, проверка прежних строк отдельной миграцией 0534 (правило миграций, решение 0244).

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
  'kb_feedback_bad', 'kb_comment_pending', 'missed_call',
  'webhook_failing'
)) NOT VALID;
COMMENT ON CONSTRAINT hdn_notifications_c1 ON hdn_notifications IS 'Виды уведомлений: перечень NOTIFICATION_KINDS модуля hdn';
