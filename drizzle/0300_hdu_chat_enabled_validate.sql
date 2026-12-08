-- Настройка "чат включён для организации" (решение 0304): проверка прежних строк для ограничения, поставленного
-- NOT VALID в 0300_hdu_chat_enabled.sql (правило миграций, решение 0244, B-M1). Все прежние строки получили false.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdu_organizations VALIDATE CONSTRAINT hdu_organizations_c10;
