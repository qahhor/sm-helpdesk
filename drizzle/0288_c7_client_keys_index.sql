-- hub:no-transaction
-- Веха C7, поток Д (решение 0277): уникальность ключа сообщения клиента в пределах автора. Две одновременные попытки
-- с одним ключом (повтор ушёл, пока первая ещё шла) дают одну строку: вторая получает отказ уникальности и сервер
-- возвращает уже записанное. Индексы частичные: строки без ключа (сотрудник, система, прежние сообщения) в них не
-- входят. Вне транзакции и без блокировки записи (решение 0039, пункт 1); описание индексов здесь, а не в COMMENT ON.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS hdt_ticket_messages_u3 ON hdt_ticket_messages (author_id, client_key) WHERE client_key IS NOT NULL;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS hdt_tickets_u3 ON hdt_tickets (author_id, client_key) WHERE client_key IS NOT NULL;
