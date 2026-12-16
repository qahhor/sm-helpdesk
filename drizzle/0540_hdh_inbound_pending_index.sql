-- hub:no-transaction
-- HDH1, часть Д (разбор hdh-improve.md, М2; решение 0600): обход неразобранных событий каналов каждую минуту
-- (requeueStaleInbound) отбирает строки без итога. Без индекса он читает все сырые события за 30 суток. Индекс
-- частичный: разобранная строка из него уходит, в нём только ждущие разбора. Вне транзакции (решение 0039, пункт 1):
-- таблица большая.
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdh_inbound_i4 ON hdh_inbound (received_on) WHERE processed_on IS NULL AND result IS NULL;
