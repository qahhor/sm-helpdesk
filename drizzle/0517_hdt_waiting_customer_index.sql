-- hub:no-transaction
-- HDT1, пункт Б2 (решение 0551): отбор напоминаний и автозакрытий "Ждём вашего ответа" по колонке
-- waiting_customer_since (миграция 0516). Индекс частичный: в него входят только ждущие клиента обращения, обычное
-- обращение при обновлении в него не пишется. Вне транзакции (решение 0039, пункт 1): таблица большая.
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdt_tickets_i37 ON hdt_tickets (waiting_customer_since) WHERE status = 'waiting_customer';
