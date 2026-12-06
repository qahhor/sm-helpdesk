-- Веха C1 (план C1, миграции; решение 0262): проверка ограничения, поставленного NOT VALID в 0265, по всем строкам
-- после независимой проверки. Прежние строки подходят: новое значение deflected только добавлено к перечню.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdh_inbound VALIDATE CONSTRAINT hdh_inbound_c3;
