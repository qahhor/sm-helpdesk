-- Веха C6, потоки А и В (ТЗ 19.11, 19.13 "события звонок и пропущенный звонок", 19.18 "перезвон 30 минут", CH-47,
-- CH-48; план C6, решения 6, 7; решение 0271).
--
-- 1. Виды события истории call (звонок привязан к обращению: направление, длительность) и missed_call (пропущенный
--    звонок). События внутренние: клиент звонков в истории не видит (ограничение hdt_ticket_events_c3).
-- 2. hdt_tickets.callback_sla_on: момент пропущенного звонка, от которого считается срок перезвона (30 рабочих
--    минут, настройка sla.callback_minutes) вместо срока первого ответа по приоритету. Пишет система при создании
--    обращения "Пропущенный звонок"; клиент колонку не меняет (её нет в списке защитного триггера клиента).
-- 3. Вид привязки call в hdu_contact_identities: гость "Неопознанных" для неизвестного номера, который не дозвонился.
--    Номер в международном виде. Это не номер пользователя (вид phone): он ничего не подтверждает и не занимает номер.
-- Проверки ставятся NOT VALID по правилу миграций (решение 0244, B-M1), VALIDATE в миграции 0282.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdt_ticket_events DROP CONSTRAINT hdt_ticket_events_c1;
ALTER TABLE hdt_ticket_events ADD CONSTRAINT hdt_ticket_events_c1
  CHECK (kind IN ('created', 'status', 'visibility', 'rated', 'priority', 'assignee', 'queue', 'due', 'rule', 'merge', 'type', 'module', 'snooze', 'bound', 'tag', 'dev_task', 'csat_review',
                  'ai_state', 'ai_answer', 'ai_handoff', 'ai_feedback', 'triage_accepted', 'known_problem', 'mode', 'call', 'missed_call')) NOT VALID;
COMMENT ON COLUMN hdt_ticket_events.kind IS 'Вид: created, status, visibility, rated, priority, assignee, queue (линия), due, rule (срабатывание правила или запуск макроса), merge, type, module, snooze, bound (привязка письма к организации), tag, dev_task, csat_review, ai_state (помощник включён или нет при создании), ai_answer (ответ или вопрос помощника), ai_handoff (передача сотруднику с причиной), ai_feedback (кнопка клиента под ответом помощника), triage_accepted (принято предложение разбора), known_problem (привязка к известной проблеме и отвязка), mode (смена режима обращения: живой чат и обычный, C3), call (звонок привязан к обращению, C6), missed_call (пропущенный звонок, C6)';

ALTER TABLE hdt_tickets ADD COLUMN callback_sla_on timestamptz;
COMMENT ON COLUMN hdt_tickets.callback_sla_on IS 'Пропущенный звонок (C6, CH-48): от этого момента срок первого ответа - перезвон за 30 рабочих минут (настройка sla.callback_minutes)';

ALTER TABLE hdu_contact_identities DROP CONSTRAINT hdu_contact_identities_c1;
ALTER TABLE hdu_contact_identities DROP CONSTRAINT hdu_contact_identities_c3;
ALTER TABLE hdu_contact_identities ADD CONSTRAINT hdu_contact_identities_c1 CHECK (kind IN ('telegram', 'whatsapp', 'phone', 'webchat', 'call', 'test')) NOT VALID;
ALTER TABLE hdu_contact_identities ADD CONSTRAINT hdu_contact_identities_c3 CHECK (
  CASE kind
    WHEN 'telegram' THEN external_id ~ '^[0-9]{1,20}$'
    WHEN 'whatsapp' THEN external_id ~ '^[0-9]{5,20}$'
    WHEN 'phone' THEN external_id ~ '^\+[0-9]{5,20}$'
    WHEN 'call' THEN external_id ~ '^\+[0-9]{5,20}$'
    ELSE external_id ~ '^[A-Za-z0-9_.:-]{1,100}$'
  END) NOT VALID;
COMMENT ON COLUMN hdu_contact_identities.kind IS 'Канал: telegram, whatsapp, phone, webchat, call (гость неизвестного номера, который звонил, C6), test (заглушка канала, не в production)';
COMMENT ON CONSTRAINT hdu_contact_identities_c1 ON hdu_contact_identities IS 'Вид канала из закрытого списка';
COMMENT ON CONSTRAINT hdu_contact_identities_c3 ON hdu_contact_identities IS 'Вид внешнего идентификатора зависит от канала';

-- 4. Вид уведомления missed_call: исполнителю открытого обращения, в которое пришёл пропущенный звонок клиента (CH-48).
--    Перечень: все виды NOTIFICATION_KINDS (src/modules/hdn/schema.ts); проверка прежних строк в 0282.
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
  'kb_feedback_bad', 'kb_comment_pending', 'missed_call'
)) NOT VALID;
COMMENT ON CONSTRAINT hdn_notifications_c1 ON hdn_notifications IS 'Виды уведомлений: перечень NOTIFICATION_KINDS модуля hdn';
