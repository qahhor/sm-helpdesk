-- Веха C0, поток В (ТЗ CH-11, CH-17, 19.6 "куда уходит ответ", 19.13 "outbox.channel получает telegram и whatsapp";
-- план C0, решения 12, 13; решение 0261): строки очереди для диалога канала и состояние "прочитано".
--
-- Ответ сотрудника в канал это строка с recipient_kind = 'thread', колонкой thread_id (диалог hdh_threads) и
-- channel по виду канала: telegram, whatsapp, webchat, test (заглушка). Текст ответа в строке не хранится, он берётся
-- из сообщения обращения при отправке (как у Telegram, решение 0036). Внешнего ключа на hdh_threads нет: модуль
-- уведомлений ниже модуля каналов по слоям (решение 0039), диалоги не удаляются (состояние closed).
-- Проверки ставятся NOT VALID: очередь держит строки 30 дней, проверка всей таблицы идёт отдельной миграцией 0264.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdn_outbox ADD COLUMN thread_id uuid;
COMMENT ON COLUMN hdn_outbox.thread_id IS 'Диалог канала (hdh_threads) у строки recipient_kind = thread: ответ сотрудника или сообщение бота в канал';

ALTER TABLE hdn_outbox DROP CONSTRAINT hdn_outbox_c1;
ALTER TABLE hdn_outbox ADD CONSTRAINT hdn_outbox_c1 CHECK (channel IN ('email', 'telegram', 'whatsapp', 'webchat', 'test')) NOT VALID;
COMMENT ON CONSTRAINT hdn_outbox_c1 ON hdn_outbox IS 'Канал строки: почта, Telegram, WhatsApp, чат, заглушка канала';

ALTER TABLE hdn_outbox DROP CONSTRAINT hdn_outbox_c2;
ALTER TABLE hdn_outbox ADD CONSTRAINT hdn_outbox_c2 CHECK (
  (recipient_kind = 'user' AND recipient_user_id IS NOT NULL AND thread_id IS NULL)
  OR (recipient_kind = 'oncall' AND recipient_user_id IS NULL AND thread_id IS NULL)
  OR (recipient_kind = 'thread' AND recipient_user_id IS NULL AND thread_id IS NOT NULL AND channel <> 'email')
) NOT VALID;
COMMENT ON CONSTRAINT hdn_outbox_c2 ON hdn_outbox IS 'Получатель: пользователь, дежурные или диалог канала (не почта)';

ALTER TABLE hdn_outbox DROP CONSTRAINT hdn_outbox_c7;
ALTER TABLE hdn_outbox ADD CONSTRAINT hdn_outbox_c7 CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed', 'skipped')) NOT VALID;
COMMENT ON CONSTRAINT hdn_outbox_c7 ON hdn_outbox IS 'Состояние строки; read только у канала, который сообщает о прочтении (CH-17)';
