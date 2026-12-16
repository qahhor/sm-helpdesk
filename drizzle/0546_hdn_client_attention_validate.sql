-- План ST1, часть Б3 (решение 0570): проверка прежних строк для ограничения hdn_notifications_c1, поставленного
-- NOT VALID в миграции 0545 (правило миграций, решение 0244). Прежние виды входят в новый перечень без изменений.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdn_notifications VALIDATE CONSTRAINT hdn_notifications_c1;
