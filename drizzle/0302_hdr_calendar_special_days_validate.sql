-- Проверка ограничений особых дней и названий календаря отдельно от их добавления (решение 0244, B-M1; план UX3,
-- решение 0316).

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdr_business_calendars VALIDATE CONSTRAINT hdr_business_calendars_c4;
ALTER TABLE hdr_business_calendars VALIDATE CONSTRAINT hdr_business_calendars_c5;
