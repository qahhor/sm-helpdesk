-- Веха C0 (план C0, миграции; решение 0261): проверка ограничений, поставленных NOT VALID в 0260 и 0261, по всем
-- строкам после независимой проверки. Прежние строки уже подходят: привязки Telegram linked с числовым
-- идентификатором и источником messenger, строки очереди почты и Telegram с прежними состояниями.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdu_contact_identities VALIDATE CONSTRAINT hdu_contact_identities_c1;
ALTER TABLE hdu_contact_identities VALIDATE CONSTRAINT hdu_contact_identities_c2;
ALTER TABLE hdu_contact_identities VALIDATE CONSTRAINT hdu_contact_identities_c3;
ALTER TABLE hdu_contact_identities VALIDATE CONSTRAINT hdu_contact_identities_c5;
ALTER TABLE hdn_outbox VALIDATE CONSTRAINT hdn_outbox_c1;
ALTER TABLE hdn_outbox VALIDATE CONSTRAINT hdn_outbox_c2;
ALTER TABLE hdn_outbox VALIDATE CONSTRAINT hdn_outbox_c7;
