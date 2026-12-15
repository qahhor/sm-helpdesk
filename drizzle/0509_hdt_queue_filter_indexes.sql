-- hub:no-transaction
-- HDT1, пункты М1 и М3 (разбор модуля hdt 14.12.2026). Файл выполняется вне транзакции (решение 0039, пункт 1): таблицы
-- большие, запись в них на время построения не блокируется.
--
-- М1. Ночное удаление обращений по сроку (решение 0511) удаляет сообщения, и база на каждое проверяет ссылку
-- hdn_outbox.message_id. Был только частичный индекс hdn_outbox_i4 по недоставленным письмам, он для проверки не годится:
-- на каждое сообщение шёл просмотр всей очереди писем при пределе запроса 30 с. Новый индекс по всем строкам со
-- ссылкой; проверка "у каждой ссылки есть индекс" в tests/integration/hdt1-fk-indexes.test.ts.
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdn_outbox_i11 ON hdn_outbox (message_id) WHERE message_id IS NOT NULL;
-- М3. Очередь "Все" с отбором приоритета или канала (src/modules/hdt/core/agent-queues.ts, filterWhere): редкое
-- значение планировщик искал просмотром всей таблицы обращений с сортировкой (тест планов на 50 тысячах). Индексы
-- частичные, только по редким значениям: обычное обращение (p2-p4 из портала) в них не входит и при обновлении записи в
-- них не добавляет (tests/integration/ticket-indexes.test.ts). Частое значение по-прежнему идёт по индексу порядка
-- показа i33: подходящих строк много, первые находятся сразу.
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdt_tickets_i35 ON hdt_tickets (priority) WHERE priority = 'p1';
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdt_tickets_i36 ON hdt_tickets (source) WHERE source <> 'portal';
