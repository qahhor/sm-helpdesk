-- Веха C6 (решение 0271): проверка прежних строк для ограничений, поставленных NOT VALID в 0281 (правило миграций,
-- решение 0244, B-M1). Каждая проверка своей командой с пределом ожидания блокировки.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdn_notifications VALIDATE CONSTRAINT hdn_notifications_c1;
ALTER TABLE hdt_ticket_events VALIDATE CONSTRAINT hdt_ticket_events_c1;
ALTER TABLE hdu_contact_identities VALIDATE CONSTRAINT hdu_contact_identities_c1;
ALTER TABLE hdu_contact_identities VALIDATE CONSTRAINT hdu_contact_identities_c3;
