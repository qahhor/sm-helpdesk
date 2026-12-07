-- Веха C5, потоки Б и В (ТЗ 19.8, 19.12 SC5, 19.20 "Окно WhatsApp", CH-32, CH-35; план C5, решения 3, 4, 7; решение
-- 0270): ответ, ждущий окна WhatsApp, и согласие клиента на уведомления в WhatsApp.
--
-- waiting: ответ сотрудника в диалог WhatsApp после закрытия суточного окна. Свободный текст не отправляется; строка
-- ждёт нового сообщения клиента (окно открылось) и тогда снова становится queued. Запасное письмо к ней уходит как
-- к недоставленной строке канала.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdn_outbox DROP CONSTRAINT hdn_outbox_c7;
ALTER TABLE hdn_outbox ADD CONSTRAINT hdn_outbox_c7 CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed', 'skipped', 'waiting')) NOT VALID;
COMMENT ON CONSTRAINT hdn_outbox_c7 ON hdn_outbox IS 'Состояние строки; read только у канала, который сообщает о прочтении (CH-17); waiting: ответ ждёт окна WhatsApp (C5)';

CREATE INDEX hdn_outbox_i10 ON hdn_outbox (thread_id, created_on) WHERE status = 'waiting';
COMMENT ON INDEX hdn_outbox_i10 IS 'Ответы, ждущие окна WhatsApp в диалоге: выпуск при новом сообщении клиента';

-- Согласие клиента на уведомления в WhatsApp (CH-35, 19.14 "WhatsApp (только с согласия)"): по умолчанию выключено.
-- Изменение пишется в журнал аудита событием notify.channels_changed с временем: это и есть запись согласия.
ALTER TABLE hdn_notification_prefs ADD COLUMN whatsapp_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN hdn_notification_prefs.whatsapp_enabled IS 'Клиент согласился получать уведомления в WhatsApp (CH-35, C5). По умолчанию нет';
