-- hub:no-transaction
-- Индексы порядка показа таблицы обращений (аудит удобства 06.12.2026, П8; план UX7, решение 11). Файл выполняется
-- вне транзакции (решение 0039, пункт 1): таблица обращений большая, запись в неё на время построения не блокируется.
--
-- Похожие обращения (src/modules/hdt/core/similar.ts) берут новые сначала: по подписи ошибки и по модулю с порядком
-- created_on desc, ticket_id desc. Прежние индексы по одной колонке находили все строки значения и сортировали их;
-- индекс с порядком показа отдаёт первые строки сразу. Новые индексы заменяют hdt_tickets_i6 (module_id) и
-- hdt_tickets_i18 (error_signature, частичный): поиск по значению и проверка внешнего ключа идут по первой колонке.
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdt_tickets_i31 ON hdt_tickets (module_id, created_on DESC, ticket_id DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdt_tickets_i32 ON hdt_tickets (error_signature, created_on DESC, ticket_id DESC) WHERE error_signature IS NOT NULL;
-- Очередь "Все" (src/modules/hdt/core/agent-queues.ts, orderOf) без условия отбора: по сроку (ближайший срок: первого
-- ответа, пока его не было, иначе решения; выражение повторяет dueOn дословно) и по ожиданию клиента, в обоих случаях
-- по возрастанию, пустые в конце, затем ticket_id. Порядок индекса по умолчанию тот же (ASC NULLS LAST).
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdt_tickets_i33 ON hdt_tickets ((CASE WHEN first_responded_on IS NULL THEN first_response_due_on ELSE resolution_due_on END), ticket_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdt_tickets_i34 ON hdt_tickets (client_waiting_since, ticket_id);
DROP INDEX CONCURRENTLY IF EXISTS hdt_tickets_i6;
DROP INDEX CONCURRENTLY IF EXISTS hdt_tickets_i18;
