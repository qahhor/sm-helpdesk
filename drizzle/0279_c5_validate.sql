-- Веха C5 (план C5, миграции; решение 0270): проверка по всем строкам ограничений, поставленных NOT VALID в 0276 и
-- 0278. Прежние строки подходят: виды кода привязки и состояния очереди только расширены.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdu_link_codes VALIDATE CONSTRAINT hdu_link_codes_c1;
ALTER TABLE hdn_outbox VALIDATE CONSTRAINT hdn_outbox_c7;
