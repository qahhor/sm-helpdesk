-- Веха C7: проверка прежних строк для ограничений, поставленных NOT VALID в 0288 (правило миграций, решение 0244,
-- B-M1). Таблицы 0283 и 0284 новые, их ограничения проверены при создании. Каждая проверка своей командой с пределом
-- ожидания блокировки.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdt_ticket_messages VALIDATE CONSTRAINT hdt_ticket_messages_c9;
ALTER TABLE hdt_tickets VALIDATE CONSTRAINT hdt_tickets_c24;
