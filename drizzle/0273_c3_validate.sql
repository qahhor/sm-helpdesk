-- Веха C3 (план C3, миграции; решение 0268): проверка по всем строкам ограничений, поставленных NOT VALID в 0270, после
-- независимой проверки. Прежние строки подходят: колонка mode появилась со значением по умолчанию async, вид события
-- mode только добавлен к перечню.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdt_tickets VALIDATE CONSTRAINT hdt_tickets_c_mode;
ALTER TABLE hdt_ticket_events VALIDATE CONSTRAINT hdt_ticket_events_c1;
