-- Веха C7, поток Д (план C7, пункт 1; ответ владельца 08.12.2026, решение 0296 пункт 4; решение 0277): сообщение
-- клиента в чате не теряется при сбое портала и не дублируется при повторе. Клиент (портал, виджет, чат на сайте)
-- создаёт у себя ключ сообщения и повторяет отправку с тем же ключом, пока сервер не ответит. Сервер по ключу узнаёт
-- уже записанное и второго сообщения не пишет.
--
-- 1. hdt_ticket_messages.client_key: ключ сообщения клиента. Есть только у сообщений клиента (author_type = client).
-- 2. hdt_tickets.client_key: ключ первого сообщения чата, которое создало обращение (текст первого сообщения лежит в
--    description, отдельной строки сообщения у него нет). Есть только у обращений из чата.
-- Уникальность ключа в пределах автора (у посетителя сайта автор - гость его сессии) ставят частичные индексы
-- миграции 0288_c7_client_keys_index.sql: CREATE INDEX CONCURRENTLY внутри транзакции не выполняется.
-- Политики RLS обеих таблиц не меняются: колонка пишется теми же операциями, что и строка. Клиент ключ не меняет:
-- client_key нет в списке колонок защитного триггера клиента (app.hdt_tickets_client_guard, миграция 0275).
-- Проверки ставятся NOT VALID по правилу миграций (решение 0244, B-M1): прежние строки без ключа, VALIDATE при приёмке.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdt_ticket_messages ADD COLUMN client_key uuid;
COMMENT ON COLUMN hdt_ticket_messages.client_key IS 'Ключ сообщения, созданный устройством клиента (C7): повтор отправки с тем же ключом не пишет второго сообщения. Только у сообщений клиента';
ALTER TABLE hdt_ticket_messages ADD CONSTRAINT hdt_ticket_messages_c9 CHECK (client_key IS NULL OR author_type = 'client') NOT VALID;
COMMENT ON CONSTRAINT hdt_ticket_messages_c9 ON hdt_ticket_messages IS 'Ключ устройства есть только у сообщения клиента';

ALTER TABLE hdt_tickets ADD COLUMN client_key uuid;
COMMENT ON COLUMN hdt_tickets.client_key IS 'Ключ первого сообщения чата, создавшего обращение (C7): повтор отправки не создаёт второго обращения. Только у обращений из чата';
ALTER TABLE hdt_tickets ADD CONSTRAINT hdt_tickets_c24 CHECK (client_key IS NULL OR source = 'chat') NOT VALID;
COMMENT ON CONSTRAINT hdt_tickets_c24 ON hdt_tickets IS 'Ключ устройства есть только у обращения из чата';
