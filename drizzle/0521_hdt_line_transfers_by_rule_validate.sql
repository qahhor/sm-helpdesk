-- HDT1, Б5 (решение 0552): проверка прежних строк для ограничения hdt_ticket_line_transfers_c2, поставленного NOT VALID
-- в миграции 0518 (правило миграций, решение 0244). Прежние строки с автором входят в новую ветку условия без изменений.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdt_ticket_line_transfers VALIDATE CONSTRAINT hdt_ticket_line_transfers_c2;
